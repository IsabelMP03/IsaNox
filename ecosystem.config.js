module.exports = {
  apps: [
    {
      name: 'isanox-backend',
      cwd: './isanox-backend',
      script: './venv/bin/uvicorn',
      args: 'main:app --host 0.0.0.0 --port 8001 --no-access-log',
      interpreter: 'none',
      restart_delay: 2000,
      max_restarts: 10,
      max_memory_restart: '300M',
      env: {
        PYTHONPATH: '.',
        PORT: 8001,
      },
    },
    {
      name: 'isanox-frontend',
      cwd: './isanox-frontend',
      script: 'server.js',
      node_args: '--max-old-space-size=128',
      restart_delay: 3000,
      max_restarts: 5,
      max_memory_restart: '150M',
      env: {
        PORT: 4201,
        NODE_ENV: 'production',
        DIST_DIR: './dist/isanox-frontend/browser',
      },
    },
  ],
};
