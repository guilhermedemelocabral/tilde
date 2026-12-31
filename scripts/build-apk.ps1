# Gera os APKs: tela + motor Windows (build.ps1), motor Linux arm64/amd64 embutido em
# jniLibs e APKs via Gradle. Dois perfis do mesmo código:
#   generico -> sem seed nem chave; applicationId app.tilde
#   pessoal  -> com o seed %USERPROFILE%\.pier\seed-pessoal.json (aliases, workspaces, host keys)
#               e a chave SSH %USERPROFILE%\.pier\fold\id_ed25519 (já autorizada nas máquinas)
#   O genérico nunca leva chave, seed, token nem senha. O build confere a chave e o seed nos dois.
# Saídas:
#   -Release            -> dist\Pier.apk (genérico, no repositório, assinado) e
#                          %USERPROFILE%\.pier\dist\Pier-pessoal.apk (pessoal, assinado)
#   (padrão ou -Debug)  -> %LOCALAPPDATA%\pier-dev\Pier-debug.apk (genérico) e
#                          %USERPROFILE%\.pier\dist\Pier-pessoal-debug.apk (pessoal)
# Pastas de build do Gradle: %USERPROFILE%\.pier\build\gradle-release e gradle-debug, para qualquer
# perfil: a pasta de build fica fora do repositório e de pastas sincronizadas com a nuvem. Nada do
# pessoal (a chave inclusive) fica em android\app\build.
# A chave de release é %USERPROFILE%\.pier\release.jks + release.properties. Nunca é recriada em
# silêncio: sem os dois arquivos, -Release falha. Só -NewKeystore cria uma chave nova (e então
# nenhum APK antigo atualiza por cima dos novos).
# O seed e a chave do pessoal nunca vão para o git nem para pastas sincronizadas com a nuvem: são
# copiados para %USERPROFILE%\.pier\pessoal-assets só logo antes do Gradle (via -PpierPessoalAssetsDir),
# e apagados no fim (e antes de começar, caso sobre de uma execução morta).
param(
    [switch]$Release,
    [switch]$Debug,
    [ValidateSet('generico', 'pessoal', 'ambos')]
    [string]$Perfil = 'ambos',
    [switch]$NewKeystore
)
$ErrorActionPreference = 'Stop'

if ($Release -and $Debug) { throw 'Use -Release ou -Debug, não os dois.' }
if ($NewKeystore -and -not $Release) { throw '-NewKeystore só vale com -Release.' }
$isRelease = [bool]$Release

$root = Split-Path -Parent $PSScriptRoot
$motor = Join-Path $root 'motor'
$android = Join-Path $root 'android'
$jni = Join-Path $android 'app/src/main/jniLibs'
$dist = Join-Path $root 'dist'
$jbr = 'C:\Program Files\Android\Android Studio\jbr'
$sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$buildTools = Join-Path $sdk 'build-tools\36.1.0'
$pierHome = Join-Path $env:USERPROFILE '.pier'
$pierDist = Join-Path $pierHome 'dist'
$pessoalAssetsDir = Join-Path $pierHome 'pessoal-assets'
$seedSrc = Join-Path $pierHome 'seed-pessoal.json'
$seedDest = Join-Path $pessoalAssetsDir 'seed.json'
$keySrc = Join-Path $pierHome 'fold\id_ed25519'
$keyDest = Join-Path $pessoalAssetsDir 'id_ed25519'
$debugOut = Join-Path $env:LOCALAPPDATA 'pier-dev'

$perfis = if ($Perfil -eq 'ambos') { @('generico', 'pessoal') } else { @($Perfil) }

# Confere os segredos de um APK do Gradle, ANTES de copiá-lo. Nunca imprime o conteúdo da chave.
# generico: sem assets/id_ed25519 nem assets/seed.json, e nenhuma entrada (descomprimida, inclusive
#   zip aninhado) com alguma linha do corpo da chave, em ASCII nem em UTF-16LE. O corpo é a 3ª
#   linha até a linha anterior a -----END. A 2ª linha é igual em toda chave ed25519 sem senha,
#   então não serve de marca.
# pessoal: assets/id_ed25519 existe e tem os mesmos bytes da chave de origem (sha256).
function Assert-ApkSecrets([string]$Apk, [string]$Perfil, [string]$KeySrc) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($Apk)
    try {
        $nomes = @($zip.Entries | ForEach-Object { $_.FullName })
        if ($Perfil -eq 'generico') {
            foreach ($proibido in @('assets/id_ed25519', 'assets/seed.json')) {
                if ($nomes -contains $proibido) { throw "APK genérico contém ${proibido}: $Apk" }
            }
            if (-not (Test-Path $KeySrc)) {
                Write-Warning "Chave $KeySrc não existe: a conferência do corpo da chave no genérico foi pulada."
            } else {
                # ISO-8859-1 (28591): um byte por caractere, sem perda; o PS 5.1 não tem Encoding.Latin1.
                $latin = [System.Text.Encoding]::GetEncoding(28591)
                $linhas = @(Get-Content -Path $KeySrc)
                $iEnd = -1
                for ($i = 0; $i -lt $linhas.Count; $i++) {
                    if ($linhas[$i] -like '-----END*') { $iEnd = $i; break }
                }
                if ($iEnd -lt 4) { throw "formato inesperado da chave de origem (sem o corpo entre BEGIN e END)" }
                $agulhas = @()
                for ($i = 2; $i -lt $iEnd; $i++) {
                    $l = $linhas[$i].Trim()
                    if ($l.Length -eq 0) { continue }
                    $agulhas += $latin.GetString([System.Text.Encoding]::ASCII.GetBytes($l))
                    $agulhas += $latin.GetString([System.Text.Encoding]::Unicode.GetBytes($l))
                }
                function Test-Agulhas([byte[]]$Dados, [string]$Rotulo, [int]$Prof) {
                    $texto = $latin.GetString($Dados)
                    foreach ($a in $agulhas) {
                        if ($texto.Contains($a)) { throw "linha do corpo da chave SSH dentro de $Rotulo em $Apk" }
                    }
                    if ($Prof -ge 3 -or $Dados.Length -lt 4 -or $Dados[0] -ne 0x50 -or $Dados[1] -ne 0x4B) { return }
                    $ms = New-Object System.IO.MemoryStream -ArgumentList (,$Dados)
                    try {
                        $interno = New-Object System.IO.Compression.ZipArchive -ArgumentList $ms, ([System.IO.Compression.ZipArchiveMode]::Read)
                    } catch {
                        $ms.Dispose()
                        return
                    }
                    try {
                        foreach ($e in $interno.Entries) {
                            if ($e.Length -eq 0) { continue }
                            $m2 = New-Object System.IO.MemoryStream
                            $s = $e.Open()
                            try { $s.CopyTo($m2) } finally { $s.Dispose() }
                            Test-Agulhas -Dados $m2.ToArray() -Rotulo "$Rotulo!$($e.FullName)" -Prof ($Prof + 1)
                            $m2.Dispose()
                        }
                    } finally {
                        $interno.Dispose()
                        $ms.Dispose()
                    }
                }
                foreach ($e in $zip.Entries) {
                    if ($e.Length -eq 0) { continue }
                    $m = New-Object System.IO.MemoryStream
                    $s = $e.Open()
                    try { $s.CopyTo($m) } finally { $s.Dispose() }
                    Test-Agulhas -Dados $m.ToArray() -Rotulo $e.FullName -Prof 1
                    $m.Dispose()
                }
            }
        } elseif ($Perfil -eq 'pessoal') {
            if ($nomes -notcontains 'assets/id_ed25519') { throw "APK pessoal sem assets/id_ed25519: $Apk" }
            if (-not (Test-Path $KeySrc)) { throw "Chave de origem $KeySrc não existe para conferir o APK pessoal." }
            $entrada = $zip.GetEntry('assets/id_ed25519')
            $ms = New-Object System.IO.MemoryStream
            $s = $entrada.Open()
            try { $s.CopyTo($ms) } finally { $s.Dispose() }
            $sha = [System.Security.Cryptography.SHA256]::Create()
            try {
                $hashApk = ([BitConverter]::ToString($sha.ComputeHash($ms.ToArray())) -replace '-', '')
            } finally {
                $sha.Dispose()
                $ms.Dispose()
            }
            $hashSrc = (Get-FileHash -Algorithm SHA256 -Path $KeySrc).Hash
            if ($hashApk -ne $hashSrc) { throw "assets/id_ed25519 do APK pessoal difere da chave de origem: $Apk" }
        } else {
            throw "perfil desconhecido: $Perfil"
        }
    } finally {
        $zip.Dispose()
    }
    Write-Host "Segredos OK ($Perfil): $(Split-Path -Leaf $Apk)"
}

if (-not (Test-Path (Join-Path $jbr 'bin\java.exe'))) { throw "JBR do Android Studio não encontrado em $jbr" }
if (-not (Test-Path $sdk)) { throw "SDK Android não encontrado em $sdk" }
if ($isRelease -and -not (Test-Path (Join-Path $buildTools 'apksigner.bat'))) {
    throw "apksigner.bat não encontrado em $buildTools"
}

# Variáveis de ambiente que o script mexe: salvar e restaurar ao sair.
$envNames = @('GOOS', 'GOARCH', 'CGO_ENABLED', 'JAVA_HOME', 'PIER_KEYSTORE_PW')
$envSaved = @{}
foreach ($n in $envNames) { $envSaved[$n] = [Environment]::GetEnvironmentVariable($n) }

# Sobra de uma execução morta: a chave e o seed nunca ficam na pasta de assets entre builds.
foreach ($f in @($keyDest, $seedDest)) {
    if (Test-Path $f) { Remove-Item -Force $f }
}
if ((Test-Path $pessoalAssetsDir) -and @(Get-ChildItem -Force -LiteralPath $pessoalAssetsDir).Count -eq 0) {
    Remove-Item -Force -LiteralPath $pessoalAssetsDir
}

$seedCopied = $false
$keyCopied = $false
try {
    if ($isRelease) {
        Write-Host '== 0/4 chave de release (fora do repositório)'
        $keystore = Join-Path $pierHome 'release.jks'
        $propsFile = Join-Path $pierHome 'release.properties'
        $hasStore = Test-Path $keystore
        $hasProps = Test-Path $propsFile
        if ($hasStore -xor $hasProps) {
            throw "Chave de release incompleta em $pierHome. Restaure os dois arquivos (release.jks e release.properties) do backup."
        }
        if (-not $hasStore) {
            if (-not $NewKeystore) {
                throw "Chave de release não encontrada em $pierHome. Restaure release.jks e release.properties do backup. Se for mesmo uma chave nova, rode de novo com -NewKeystore: quem já instalou o APK com a chave antiga não consegue atualizar por cima."
            }
            New-Item -ItemType Directory -Force -Path $pierHome | Out-Null
            $bytes = New-Object byte[] 32
            [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
            $pw = -join ($bytes | ForEach-Object { $_.ToString('x2') })
            # A senha vai por variável de ambiente (-storepass:env), não na linha de comando.
            $env:PIER_KEYSTORE_PW = $pw
            & (Join-Path $jbr 'bin\keytool.exe') -genkeypair -keystore $keystore -storetype PKCS12 `
                -alias pier -keyalg RSA -keysize 2048 -validity 10000 `
                -storepass:env PIER_KEYSTORE_PW -keypass:env PIER_KEYSTORE_PW `
                -dname 'CN=Tilde' | Out-Null
            $keytoolExit = $LASTEXITCODE
            $env:PIER_KEYSTORE_PW = $null
            if ($keytoolExit -ne 0) { throw "keytool falhou (código $keytoolExit)" }
            Set-Content -Path $propsFile -Value @("storePassword=$pw", "keyPassword=$pw", 'keyAlias=pier') -Encoding ASCII
            Write-Host "Chave NOVA criada: $keystore (senha em $propsFile). Faça backup dos dois arquivos agora."
        }
    }

    if ($perfis -contains 'pessoal') {
        # Só confere aqui; a cópia para a pasta de assets é feita logo antes do Gradle.
        if (-not (Test-Path $seedSrc)) {
            throw "Seed da versão pessoal não encontrado: $seedSrc. Sem ele o APK pessoal sairia vazio. Crie o arquivo ou use -Perfil generico."
        }
        # A chave do Fold: o APK pessoal sem ela pediria cadastro manual, então falta é erro.
        if (-not (Test-Path $keySrc)) {
            throw "Chave SSH da versão pessoal não encontrada: $keySrc. Restaure o arquivo ou use -Perfil generico."
        }
        $primeiraLinha = Get-Content -Path $keySrc -TotalCount 1
        if ($primeiraLinha -cne '-----BEGIN OPENSSH PRIVATE KEY-----') {
            throw "Chave $keySrc não está no formato OpenSSH esperado (primeira linha diferente). Nada foi copiado."
        }
    }

    Write-Host '== 1/4 tela e motor Windows'
    & (Join-Path $PSScriptRoot 'build.ps1')
    if ($LASTEXITCODE -ne 0) { throw "build.ps1 falhou (código $LASTEXITCODE)" }

    Write-Host '== 2/4 motor Linux (arm64, amd64) em jniLibs'
    $targets = @(
        @{ Abi = 'arm64-v8a'; GoArch = 'arm64' },
        @{ Abi = 'x86_64'; GoArch = 'amd64' }
    )
    Push-Location $motor
    try {
        foreach ($t in $targets) {
            $out = Join-Path $jni "$($t.Abi)\libpier.so"
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
            $env:GOOS = 'linux'
            $env:GOARCH = $t.GoArch
            $env:CGO_ENABLED = '0'
            go build -trimpath -o $out ./cmd/pier
            if ($LASTEXITCODE -ne 0) { throw "go build linux/$($t.GoArch) falhou (código $LASTEXITCODE)" }
        }
    } finally {
        Pop-Location
    }

    if ($perfis -contains 'pessoal') {
        # Segredos do pessoal entram nos assets só agora, e a flag vai antes da cópia: se a cópia
        # falhar pela metade, o finally ainda apaga o arquivo.
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $seedDest) | Out-Null
        $seedCopied = $true
        Copy-Item -Path $seedSrc -Destination $seedDest -Force
        $keyCopied = $true
        Copy-Item -Path $keySrc -Destination $keyDest -Force
    }

    $variant = if ($isRelease) { 'Release' } else { 'Debug' }
    $variantLower = $variant.ToLower()
    $tasks = @($perfis | ForEach-Object { 'assemble' + $_.Substring(0, 1).ToUpper() + $_.Substring(1) + $variant })
    # Pasta de build sempre fora do repositório e de pasta sincronizada com a nuvem.
    $gradleBuild = Join-Path $pierHome "build\gradle-$variantLower"
    $gradleArgs = @("-PpierBuildDir=$gradleBuild")
    if ($perfis -contains 'pessoal') {
        $gradleArgs += "-PpierPessoalAssetsDir=$pessoalAssetsDir"
    }
    $buildOut = Join-Path $gradleBuild 'outputs\apk'
    Write-Host "== 3/4 APK $variantLower (Gradle): $($tasks -join ', ')"
    # local.properties: caminho do SDK com as barras e o dois-pontos escapados.
    $sdkEscaped = $sdk.Replace('\', '\\').Replace(':', '\:')
    Set-Content -Path (Join-Path $android 'local.properties') -Value "sdk.dir=$sdkEscaped" -Encoding ASCII

    $env:JAVA_HOME = $jbr
    Push-Location $android
    try {
        & (Join-Path $android 'gradlew.bat') @gradleArgs @tasks
        if ($LASTEXITCODE -ne 0) { throw "gradle $($tasks -join ' ') falhou (código $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }

    Write-Host '== 4/4 dist'
    $dests = @()
    foreach ($p in $perfis) {
        $apk = Join-Path $buildOut "$p\$variantLower\app-$p-$variantLower.apk"
        if (-not (Test-Path $apk)) { throw "APK não encontrado em $apk" }
        # Confere a saída do Gradle antes de copiar: se falhar, nada vai para o destino.
        Assert-ApkSecrets -Apk $apk -Perfil $p -KeySrc $keySrc
        if ($isRelease) {
            if ($p -eq 'generico') {
                New-Item -ItemType Directory -Force -Path $dist | Out-Null
                $dest = Join-Path $dist 'Pier.apk'
            } else {
                New-Item -ItemType Directory -Force -Path $pierDist | Out-Null
                $dest = Join-Path $pierDist 'Pier-pessoal.apk'
            }
        } else {
            if ($p -eq 'generico') {
                New-Item -ItemType Directory -Force -Path $debugOut | Out-Null
                $dest = Join-Path $debugOut 'Pier-debug.apk'
            } else {
                New-Item -ItemType Directory -Force -Path $pierDist | Out-Null
                $dest = Join-Path $pierDist 'Pier-pessoal-debug.apk'
            }
        }
        Copy-Item -Path $apk -Destination $dest -Force
        if ($isRelease) {
            & (Join-Path $buildTools 'apksigner.bat') verify --print-certs $dest | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "apksigner verify falhou para $dest" }
        }
        $dests += $dest
    }

    foreach ($d in $dests) { Write-Host "OK: $d" }
} finally {
    if ($seedCopied -and (Test-Path $seedDest)) { Remove-Item -Force $seedDest }
    if ($keyCopied -and (Test-Path $keyDest)) { Remove-Item -Force $keyDest }
    if ((Test-Path $pessoalAssetsDir) -and @(Get-ChildItem -Force -LiteralPath $pessoalAssetsDir).Count -eq 0) {
        Remove-Item -Force -LiteralPath $pessoalAssetsDir
    }
    foreach ($n in $envNames) { [Environment]::SetEnvironmentVariable($n, $envSaved[$n]) }
}
