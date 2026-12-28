// Read when AppModule is imported, so it has to be set before any test file loads.
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_PER_MINUTE = '1000';
