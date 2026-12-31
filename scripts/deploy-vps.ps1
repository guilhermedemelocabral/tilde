#Requires -Version 7.2
# Publica o motor Pier numa máquina por SSH: tela embutida, binário linux/amd64, unidade systemd e
# health check.
# Uso: scripts\deploy-vps.ps1 -Listen <ip>:<porta> [-Target <apelido ssh>] [-ValidateOnly]
#   -Listen  obrigatório, sem padrão: o endereço em que a tela vai escutar na máquina. Tem de ser o IPv4
#            da Tailscale dela (100.64.0.0/10) e a porta. Exemplo: -Listen 100.64.0.1:7681.
#   -Target  apelido SSH da máquina (padrão 'vps'). Só letras, números, ponto, traço, sublinhado e @, sem
#            começar com traço: um valor que começa com traço viraria opção do ssh.
#   -ValidateOnly  só confere o -Listen e o -Target e sai, sem tocar na máquina.
# Com [CmdletBinding()], valor a mais ou parâmetro desconhecido na chamada dá erro antes de qualquer passo.
[CmdletBinding()]
param(
    [string]$Target = 'vps',
    [string]$Listen = '',
    [switch]$ValidateOnly
)
$ErrorActionPreference = 'Stop'
if (-not $Listen) { throw "Informe -Listen <ip>:<porta>, o IPv4 da Tailscale da máquina e a porta. Exemplo: -Listen 100.64.0.1:7681" }

$root = Split-Path -Parent $PSScriptRoot
$motor = Join-Path $root 'motor'
$unitSrc = Join-Path $root 'deploy/pier.service'
$bin = Join-Path $motor 'pier-linux'

# Guarda do -Listen: IPv4 canônico, só Tailscale (100.64.0.0/10), porta 1..65535.
if ($Listen -notmatch '^([0-9.]+):(\d+)\z') { throw "-Listen deve ser ip:porta (recebido '$Listen')" }
$h = $Matches[1]
$p = [long]$Matches[2]
$ip = [ipaddress]$h
if ($ip.ToString() -ne $h) { throw "-Listen tem de ser IPv4 canônico (recebido '$Listen')" }
$b = $ip.GetAddressBytes()
if ($b[0] -ne 100 -or ($b[1] -band 0xC0) -ne 64) { throw "-Listen tem de ser IP da Tailscale (100.64.0.0/10), recebido '$Listen'" }
if ($p -lt 1 -or $p -gt 65535) { throw "-Listen: porta fora de 1..65535 (recebido '$Listen')" }
# Guarda do -Target, antes do primeiro ssh: apelido simples, que não pode virar opção do ssh nem do scp.
if ($Target -notmatch '^(?!-)[A-Za-z0-9._@-]+\z') { throw "-Target deve ser um apelido SSH simples (letras, números, ponto, traço, sublinhado e @, sem começar com traço), recebido '$Target'" }
if ($ValidateOnly) { Write-Host "-Listen OK: $Listen"; return }
$port = [string]$p
$healthUrl = "http://$Listen/api/health"

Push-Location $root
try {
    # 1. Tela (ui/) embutida no motor.
    & (Join-Path $PSScriptRoot 'build.ps1')
    if ($LASTEXITCODE -ne 0) { throw "build.ps1 falhou (código $LASTEXITCODE)" }

    # 2. Binário cruzado para linux/amd64.
    Push-Location $motor
    try {
        $env:GOOS = 'linux'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
        go build -trimpath -o pier-linux ./cmd/pier
        if ($LASTEXITCODE -ne 0) { throw "go build linux falhou (código $LASTEXITCODE)" }
    } finally {
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
        Pop-Location
    }

    # 3. Porta 7681 ocupada por outro processo (não pelo próprio pier) aborta o deploy.
    $busy = ssh $Target "ss -tlnp | grep -q ':$port ' && ! systemctl is-active --quiet pier && echo OCUPADA; true"
    if ($LASTEXITCODE -ne 0) { throw "ssh $Target falhou (código $LASTEXITCODE)" }
    if ("$busy" -match 'OCUPADA') { throw "porta $port ocupada por outro processo" }

    # 4. Binário novo para um arquivo temporário na VPS.
    ssh $Target 'mkdir -p /opt/pier'
    if ($LASTEXITCODE -ne 0) { throw "mkdir na VPS falhou (código $LASTEXITCODE)" }
    scp 'motor/pier-linux' "${Target}:/opt/pier/pier.new"
    if ($LASTEXITCODE -ne 0) { throw "scp do binário falhou (código $LASTEXITCODE)" }

    # 5. Backup da unidade atual (quieto na primeira instalação), antes de sobrescrevê-la.
    ssh $Target 'set -e; [ ! -e /etc/systemd/system/pier.service ] || cp -f /etc/systemd/system/pier.service /etc/systemd/system/pier.service.prev'
    if ($LASTEXITCODE -ne 0) { throw "backup da unidade na VPS falhou (código $LASTEXITCODE)" }

    # 6. Unidade systemd com o endereço de -Listen (o arquivo do repositório traz um de exemplo), em LF.
    $unitText = (Get-Content -Raw -LiteralPath $unitSrc) -replace "`r`n", "`n"
    $unitText = $unitText -replace '--listen \S+', "--listen $Listen"
    $tmpUnit = Join-Path ([System.IO.Path]::GetTempPath()) "pier-$([guid]::NewGuid().ToString('N')).service"
    try {
        [System.IO.File]::WriteAllText($tmpUnit, $unitText)
        scp $tmpUnit "${Target}:/etc/systemd/system/pier.service"
        if ($LASTEXITCODE -ne 0) { throw "scp da unidade falhou (código $LASTEXITCODE)" }
    } finally {
        Remove-Item -LiteralPath $tmpUnit -ErrorAction SilentlyContinue
    }

    # 7. Backup do binário atual, troca e (re)inicia o serviço.
    $remote = 'set -e; install -d -m 0700 /var/lib/pier; chmod 0755 /opt/pier/pier.new; [ ! -e /opt/pier/pier ] || cp -f /opt/pier/pier /opt/pier/pier.prev; mv /opt/pier/pier.new /opt/pier/pier; systemctl daemon-reload; systemctl enable pier; systemctl restart pier'
    ssh $Target $remote
    if ($LASTEXITCODE -ne 0) { throw "ativação remota falhou (código $LASTEXITCODE)" }

    # 8. Health: até 15 s, a partir do PC.
    $ok = $false
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $resp = & curl.exe -s --max-time 2 $healthUrl
        if ("$resp" -match '"ok"\s*:\s*true') { $ok = $true; break }
        Start-Sleep -Seconds 1
    }
    if (-not $ok) {
        Write-Host "Pier não respondeu com ok em $healthUrl em 15 s. Diagnóstico:"
        # Sem checar $LASTEXITCODE: systemctl status sai com 3 quando a unidade falhou.
        ssh $Target 'systemctl --no-pager status pier; journalctl -u pier -n 30 --no-pager; true'
        Write-Host "para voltar (binário e unidade):"
        Write-Host "  ssh $Target 'mv /opt/pier/pier.prev /opt/pier/pier && mv /etc/systemd/system/pier.service.prev /etc/systemd/system/pier.service && systemctl daemon-reload && systemctl restart pier'"
        exit 1
    }
    Write-Host "Pier no ar: http://$Listen"
} finally {
    # 9. Limpeza do binário local.
    Remove-Item -LiteralPath $bin -ErrorAction SilentlyContinue
    Pop-Location
}
