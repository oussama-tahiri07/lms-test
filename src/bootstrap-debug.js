// src/bootstrap-debug.js
console.log('Bootstrap debug starting...');

const step = (name, fn) => {
  try {
    console.log(`-> [CHECK] ${name} ...`);
    const res = fn();
    console.log(`   [OK] ${name}`);
    return res;
  } catch (err) {
    console.error(`   [ERROR] ${name}:`, err && (err.stack || err.message || err));
    process.exit(1);
  }
};

// 1) config
step('config', () => require('../config'));

// 2) logger
step('logger', () => require('./utils/logger'));

// 3) database connection module
step('database/connection', () => require('./database/connection'));

// 4) sync service
step('services/sync', () => require('./services/sync'));

// 5) scheduler service
step('services/scheduler', () => require('./services/scheduler'));

// 6) a few api route modules
const apiModules = [
  './api/auth',
  './api/config',
  './api/sync',
  './api/students',
  './api/courses',
  './api/grades',
  './api/submissions',
  './api/attendance',
  './api/analytics',
  './api/health'
];

apiModules.forEach(mod => step(mod, () => require(mod)));

console.log('All required modules loaded successfully. If this finishes, the error likely happens at runtime (db.initialize or service.initialize).');
