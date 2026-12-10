import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateEnv } from '../src/config/env.schema.js';

const VALID_SECRET = '9f8e7d6c5b4a39281726354453627180abcdef1234567890';
const VALID_DB_URL = 'postgresql://devflow:strong_db_pass_99@db.example.com:5432/devflow?schema=public';
const LOCAL_DB_URL = 'postgresql://devflow:devflow_local_password@localhost:5432/devflow?schema=public';

test('validateEnv applies safe local defaults when optional variables are omitted', () => {
  const result = validateEnv({
    DATABASE_URL: LOCAL_DB_URL,
    JWT_SECRET: VALID_SECRET,
  });

  assert.deepEqual(result, {
    nodeEnv: 'development',
    port: 5000,
    clientUrl: 'http://localhost:5173',
    databaseUrl: LOCAL_DB_URL,
    jwtSecret: VALID_SECRET,
    jwtExpiresIn: '1d',
  });
});

test('validateEnv accepts explicit valid configuration values', () => {
  const result = validateEnv({
    NODE_ENV: 'production',
    PORT: '8080',
    CLIENT_URL: 'https://app.devflow.example.com',
    DATABASE_URL: VALID_DB_URL,
    JWT_SECRET: VALID_SECRET,
    JWT_EXPIRES_IN: '12h',
  });

  assert.deepEqual(result, {
    nodeEnv: 'production',
    port: 8080,
    clientUrl: 'https://app.devflow.example.com',
    databaseUrl: VALID_DB_URL,
    jwtSecret: VALID_SECRET,
    jwtExpiresIn: '12h',
  });
});

test('validateEnv fails fast when required variables are missing', () => {
  assert.throws(
    () => validateEnv({}),
    (err) => {
      assert.match(err.message, /DATABASE_URL: is required/);
      assert.match(err.message, /JWT_SECRET: is required/);
      return true;
    }
  );
});

test('validateEnv rejects invalid NODE_ENV, PORT, CLIENT_URL, DATABASE_URL, and JWT_EXPIRES_IN', () => {
  assert.throws(
    () =>
      validateEnv({
        NODE_ENV: 'staging',
        PORT: 'not-a-port',
        CLIENT_URL: 'ftp://invalid.local',
        DATABASE_URL: 'mysql://user:pass@localhost:3306/devflow',
        JWT_SECRET: VALID_SECRET,
        JWT_EXPIRES_IN: '0d',
      }),
    (err) => {
      assert.match(err.message, /NODE_ENV:/);
      assert.match(err.message, /PORT:/);
      assert.match(err.message, /CLIENT_URL:/);
      assert.match(err.message, /DATABASE_URL:/);
      assert.match(err.message, /JWT_EXPIRES_IN:/);
      return true;
    }
  );

  assert.throws(
    () =>
      validateEnv({
        PORT: '65536',
        DATABASE_URL: LOCAL_DB_URL,
        JWT_SECRET: VALID_SECRET,
      }),
    /PORT: must be an integer between 1 and 65535/
  );
});

test('validateEnv rejects weak JWT_SECRET values', () => {
  const weakSecrets = [
    'too_short_secret',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    `  ${VALID_SECRET}`,
    'changeme_please_make_this_at_least_32_characters',
  ];

  for (const weakSecret of weakSecrets) {
    assert.throws(
      () =>
        validateEnv({
          DATABASE_URL: LOCAL_DB_URL,
          JWT_SECRET: weakSecret,
        }),
      (err) => {
        assert.match(err.message, /JWT_SECRET:/);
        assert.equal(err.message.includes(weakSecret), false);
        return true;
      }
    );
  }
});

test('validateEnv enforces stricter requirements in production', () => {
  assert.throws(
    () =>
      validateEnv({
        NODE_ENV: 'production',
        CLIENT_URL: 'http://localhost:5173',
        DATABASE_URL: LOCAL_DB_URL,
        JWT_SECRET: 'replace_this_with_a_long_random_secret_at_least_32_characters',
      }),
    (err) => {
      assert.match(err.message, /CLIENT_URL:/);
      assert.match(err.message, /DATABASE_URL:/);
      assert.match(err.message, /JWT_SECRET:/);
      return true;
    }
  );

  assert.throws(
    () =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: VALID_DB_URL,
        JWT_SECRET: VALID_SECRET,
      }),
    /CLIENT_URL: is required in production/
  );

  assert.throws(
    () =>
      validateEnv({
        NODE_ENV: 'production',
        CLIENT_URL: 'http://[::1]:5173',
        DATABASE_URL: VALID_DB_URL,
        JWT_SECRET: VALID_SECRET,
      }),
    /CLIENT_URL: must not point to localhost or a loopback address in production/
  );
});

test('validateEnv never prints secret values in thrown errors', () => {
  const sensitiveDbSecret = 'super_sensitive_db_password_XYZ_987';
  const sensitiveJwtSecret = 'short_secret_value_DO_NOT_PRINT_123';
  const dbUrlWithSecret = `http://user:${sensitiveDbSecret}@db.internal:5432/devflow`;

  assert.throws(
    () =>
      validateEnv({
        DATABASE_URL: dbUrlWithSecret,
        JWT_SECRET: sensitiveJwtSecret,
      }),
    (err) => {
      assert.equal(err.message.includes(sensitiveDbSecret), false);
      assert.equal(err.message.includes(dbUrlWithSecret), false);
      assert.equal(err.message.includes(sensitiveJwtSecret), false);
      return true;
    }
  );
});

test('server env.js fails fast on startup without printing secrets', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const envModulePath = path.resolve(__dirname, '../src/config/env.js');
  const sensitiveJwt = 'short_secret_do_not_print';

  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import ${JSON.stringify(envModulePath)};`],
    {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: LOCAL_DB_URL,
        JWT_SECRET: sensitiveJwt,
      },
      encoding: 'utf8',
    }
  );

  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /Invalid environment configuration:/);
  assert.match(child.stderr, /JWT_SECRET:/);
  assert.equal(child.stderr.includes(sensitiveJwt), false);
  assert.equal(child.stderr.includes('devflow_local_password'), false);
});
