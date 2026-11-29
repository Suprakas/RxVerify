process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.LOCK_MINUTES = '10';
process.env.AI_EXTRACTION_ENABLED = 'false';
process.env.STORAGE_DRIVER = 'local';
// Tests always start from the same AI settings, whatever the local .env says.
process.env.AI_PROVIDER = 'openai';
process.env.AI_API_KEY = '';
process.env.AI_MODEL = 'test-model';
process.env.DNS_SERVERS = '';