// The p({ ... }) rows of a .jrl file: each row's name, the // comments directly above it or inside it, and its
// body with the triple-quoted strings emptied (so a script's text is not read as fields).
'use strict';

function cspecRows(text) {
  const rows = [], lines = text.split('\n');
  for ( let i = 0 ; i < lines.length ; i++ ) {
    if ( ! /^p\(\{/.test(lines[i]) ) continue;
    let j = i, body = '', inTriple = false;
    for ( ; j < lines.length ; j++ ) {
      body += lines[j] + '\n';
      if ( ( lines[j].split('"""').length - 1 ) % 2 ) inTriple = ! inTriple;
      // a one-line row ends on its first line
      if ( ! inTriple && ( /^\}\)/.test(lines[j]) || ( j === i && /\}\)\s*$/.test(lines[j]) ) ) ) break;
    }
    // the // lines just above the row; a blank line ends them
    const above = [];
    for ( let k = i - 1 ; k >= 0 && /^\s*\/\//.test(lines[k]) ; k-- ) above.unshift(lines[k]);
    const bare = body.replace(/"""[\s\S]*?"""/g, '""').split('\n').filter((l) => ! /^\s*\/\//.test(l)).join('\n');
    const inside = body.split('\n').filter((l) => /^\s*\/\//.test(l));
    const name = /"name"\s*:\s*"([^"]+)"/.exec(bare);
    if ( name ) rows.push({ name: name[1], bare, comments: above.concat(inside).join('\n') });
    i = j;
  }
  return rows;
}

module.exports = { cspecRows };
