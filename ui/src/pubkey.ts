// Linha pronta para ~/.ssh/authorized_keys do host. Roda em sh POSIX e é repetível:
//   1. cria ~/.ssh com permissão 700;
//   2. não duplica a chave: se já existe uma linha com o mesmo tipo e o mesmo blob base64,
//      não mexe no arquivo. Opções no começo da linha (from="...", no-pty) e o comentário no
//      fim não contam; o awk procura o par "tipo blob" em qualquer campo da linha;
//   3. se o arquivo não está vazio e a última linha não termina em \n, põe uma quebra antes,
//      para a chave nova não grudar na última linha existente (uma chave de outra máquina
//      perdida ali é acesso perdido);
//   4. acrescenta a chave e deixa o arquivo em 600.
// A chave vai entre aspas simples; cada aspas simples dentro dela vira '\'' para o shell.
// Tipo e blob vêm da própria chave ("ssh-ed25519 AAAA... comentário"): a chave do motor sempre tem os dois.
export function authorizedKeysLine(key: string): string {
  const q = `'${key.replaceAll("'", String.raw`'\''`)}'`;
  const [type = "", blob = ""] = key.trim().split(/\s+/);
  const t = `'${type.replaceAll("'", String.raw`'\''`)}'`;
  const b = `'${blob.replaceAll("'", String.raw`'\''`)}'`;
  const f = "~/.ssh/authorized_keys";
  // awk sai com 0 se achar o par tipo+blob; sem arquivo ele sai com erro, então a chave é acrescentada.
  const has = `awk -v t=${t} -v b=${b} '{ for (i = 1; i < NF; i++) if ($i == t && $(i + 1) == b) found = 1 } END { exit !found }' ${f} 2>/dev/null`;
  return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && { ${has} || { [ -s ${f} ] && [ -n "$(tail -c1 ${f})" ] && echo >> ${f}; echo ${q} >> ${f}; }; } && chmod 600 ${f}`;
}
