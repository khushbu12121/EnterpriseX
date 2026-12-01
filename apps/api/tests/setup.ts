process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/enterprisex_test';
process.env.STORAGE_DIR = process.env.STORAGE_DIR ?? './.test-storage';
process.env.EMAIL_LOG_FILE = './.test-storage/email.log';
