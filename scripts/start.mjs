// `npm start` always runs the real server with production configuration.
process.env.NODE_ENV = 'production';
await import('../server/src/start.js');