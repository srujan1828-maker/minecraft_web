const fs = require('fs');
const path = require('path');

const srcPath = path.join(__dirname, '..', 'frontend', 'public', 'eaglercraft.html');
const destPath = path.join(__dirname, '..', 'frontend', 'index.html');
const distDestPath = path.join(__dirname, '..', 'frontend', 'dist', 'index.html');

console.log('Reading Eaglercraft original Minecraft client...');
let html = fs.readFileSync(srcPath, 'utf8');

// Pre-configure local flying-squid server in window.eaglercraftXOpts
html = html.replace(
  'window.eaglercraftXOpts = {',
  'window.eaglercraftXOpts = {\n\tservers: [{ addr: "ws://localhost:8080", name: "Local flying-squid Server" }],'
);

// Start game instantly without countdown
html = html.replace('var launchSkipCountdown = false;', 'var launchSkipCountdown = true;');

fs.writeFileSync(destPath, html);
console.log('Written to frontend/index.html');

try {
  fs.mkdirSync(path.dirname(distDestPath), { recursive: true });
  fs.writeFileSync(distDestPath, html);
  console.log('Written to frontend/dist/index.html');
} catch (e) {
  console.warn('Could not write to dist:', e.message);
}
