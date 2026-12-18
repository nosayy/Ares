import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(__dirname));

// Fallback for SPA routing if needed
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/src/') || req.path.startsWith('/assets/') || req.path.startsWith('/tests/') || req.path.startsWith('/scripts/') || req.path.includes('.')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ARES Game Studio running at http://0.0.0.0:${PORT}`);
});
