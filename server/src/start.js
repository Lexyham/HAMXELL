// Entry point for `npm start`: a normal start is a production start unless the environment says otherwise.
process.env.NODE_ENV ||= 'production';
if (process.env.NODE_ENV !== 'production') {
  console.error('npm start only runs with NODE_ENV=production or unset. Use npm run dev for local development.');
  process.exit(1);
}
await import('./main.js');
