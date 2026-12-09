var css = require('fs').readFileSync('public/style.css', 'utf8');
var lines = css.split('\n');
for(var i=0;i<lines.length;i++){
  var l = lines[i];
  if(l.includes('data-theme=') || l.includes('heatShimmer') || l.includes('spring-bg') || l.includes('.site-nav') || l.includes('.site-footer') || l.includes('/* ===== ')){
    console.log((i+1)+': '+l.trim().substring(0,90));
  }
}