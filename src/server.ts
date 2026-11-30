import { app } from './app';
import { initDb, seedDb } from './db';

const PORT = process.env.PORT || 5000;

initDb();
seedDb();

app.listen(PORT, () => {
  console.log(`Job Work Backend running on http://localhost:${PORT}`);
});