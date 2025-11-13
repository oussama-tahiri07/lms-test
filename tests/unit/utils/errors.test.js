const {
  BaseError,
  DatabaseError,
  OAuthError,
  AdapterError,
  ValidationError,
  SyncError,
  createDatabaseError,
  createAdapterError,
  createValidationError,
  isOperationalError
} = require('../../../src/utils/errors');

describe('Error Classes', () => {
  describe('BaseError', () => {
    test('should create a base error with default values', () => {
      const error = new BaseError('Test message');

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(BaseError);
      expect(error.name).toBe('BaseError');
      expect(error.message).toBe('Test message');
      expect(error.statusCode).toBe(500);
      expect(error.code).toBe('INTERNAL_ERROR');
      expect(error.details).toEqual({});
      expect(error.isOperational).toBe(true);
      expect(error.timestamp).toBeDefined();
    });

    test('should create a base error with custom values', () => {
      const details = { field: 'test' };
      const error = new BaseError('Custom message', 400, 'CUSTOM_ERROR', details);

      expect(error.message).toBe('Custom message');
      expect(error.statusCode).toBe(400);
      expect(error.code).toBe('CUSTOM_ERROR');
      expect(error.details).toEqual(details);
    });

    test('should serialize to JSON correctly', () => {
      const error = new BaseError('Test message', 400, 'TEST_ERROR', { field: 'test' });
      const json = error.toJSON();

      expect(json.name).toBe('BaseError');
      expect(json.message).toBe('Test message');
      expect(json.statusCode).toBe(400);
      expect(json.code).toBe('TEST_ERROR');
      expect(json.details).toEqual({ field: 'test' });
      expect(json.timestamp).toBeDefined();
      expect(json.stack).toBeDefined();
    });
  });

  describe('DatabaseError', () => {
    test('should create a database error', () => {
      const error = new DatabaseError('Database connection failed');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(DatabaseError);
      expect(error.code).toBe('DATABASE_ERROR');
      expect(error.statusCode).toBe(500);
    });
  });

  describe('OAuthError', () => {
    test('should create an OAuth error with default values', () => {
      const error = new OAuthError('OAuth token invalid');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(OAuthError);
      expect(error.code).toBe('OAUTH_ERROR');
      expect(error.statusCode).toBe(401);
    });

    test('should create an OAuth error with custom values', () => {
      const error = new OAuthError('Custom OAuth error', 403, 'OAUTH_FORBIDDEN', { platform: 'canvas' });

      expect(error.statusCode).toBe(403);
      expect(error.code).toBe('OAUTH_FORBIDDEN');
      expect(error.details.platform).toBe('canvas');
    });
  });

  describe('AdapterError', () => {
    test('should create an adapter error with platform', () => {
      const error = new AdapterError('API call failed', 502, 'moodle');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(AdapterError);
      expect(error.code).toBe('ADAPTER_ERROR');
      expect(error.statusCode).toBe(502);
      expect(error.details.platform).toBe('moodle');
    });
  });

  describe('ValidationError', () => {
    test('should create a validation error', () => {
      const error = new ValidationError('Invalid email format', 'email', 'invalid-email');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.statusCode).toBe(400);
      expect(error.details.field).toBe('email');
      expect(error.details.value).toBe('invalid-email');
    });
  });

  describe('SyncError', () => {
    test('should create a sync error with platform and type', () => {
      const error = new SyncError('Sync failed', 'canvas', 'grades');

      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(SyncError);
      expect(error.code).toBe('SYNC_ERROR');
      expect(error.details.platform).toBe('canvas');
      expect(error.details.syncType).toBe('grades');
    });
  });
});

describe('Error Utility Functions', () => {
  describe('isOperationalError', () => {
    test('should return true for operational errors', () => {
      const operationalError = new ValidationError('Invalid data');
      operationalError.isOperational = true;

      expect(isOperationalError(operationalError)).toBe(true);
    });

    test('should return false for non-operational errors', () => {
      const nonOperationalError = new Error('System error');

      expect(isOperationalError(nonOperationalError)).toBe(false);
    });

    test('should return false for errors without isOperational property', () => {
      const plainError = { message: 'Plain error object' };

      expect(isOperationalError(plainError)).toBe(false);
    });
  });

  describe('createDatabaseError', () => {
    test('should create database error from connection refused', () => {
      const originalError = new Error('ECONNREFUSED');
      originalError.code = 'ECONNREFUSED';

      const dbError = createDatabaseError(originalError, 'SELECT * FROM users');

      expect(dbError).toBeInstanceOf(DatabaseConnectionError);
      expect(dbError.message).toContain('connection refused');
      expect(dbError.details.originalError).toContain('ECONNREFUSED');
    });

    test('should create database error from unique violation', () => {
      const originalError = new Error('Unique violation');
      originalError.code = '23505';

      const dbError = createDatabaseError(originalError, 'INSERT INTO users');

      expect(dbError).toBeInstanceOf(DatabaseQueryError);
      expect(dbError.message).toContain('already exists');
      expect(dbError.details.errorCode).toBe('UNIQUE_VIOLATION');
    });

    test('should create generic database error for unknown error code', () => {
      const originalError = new Error('Unknown database error');
      originalError.code = 'UNKNOWN';

      const dbError = createDatabaseError(originalError);

      expect(dbError).toBeInstanceOf(DatabaseQueryError);
      expect(dbError.message).toBe('Unknown database error');
      expect(dbError.details.errorCode).toBe('UNKNOWN');
    });
  });

  describe('createAdapterError', () => {
    test('should create adapter error from HTTP response error', () => {
      const originalError = new Error('Request failed');
      originalError.response = {
        status: 401,
        data: { message: 'Unauthorized' }
      };

      const adapterError = createAdapterError(originalError, 'moodle', 'https://api.moodle.com');

      expect(adapterError).toBeInstanceOf(APIAuthenticationError);
      expect(adapterError.statusCode).toBe(401);
      expect(adapterError.details.platform).toBe('moodle');
    });

    test('should create adapter error from rate limit response', () => {
      const originalError = new Error('Rate limited');
      originalError.response = {
        status: 429,
        headers: { 'retry-after': '60' }
      };

      const adapterError = createAdapterError(originalError, 'canvas');

      expect(adapterError).toBeInstanceOf(APIRateLimitError);
      expect(adapterError.statusCode).toBe(429);
      expect(adapterError.details.retryAfter).toBe('60');
    });

    test('should create adapter error from network error', () => {
      const originalError = new Error('Network unreachable');
      originalError.code = 'ENOTFOUND';

      const adapterError = createAdapterError(originalError, 'moodle', 'https://api.moodle.com');

      expect(adapterError).toBeInstanceOf(AdapterError);
      expect(adapterError.statusCode).toBe(502);
      expect(adapterError.details.platform).toBe('moodle');
      expect(adapterError.details.url).toBe('https://api.moodle.com');
    });

    test('should create adapter error from timeout', () => {
      const originalError = new Error('Request timeout');
      originalError.code = 'ECONNABORTED';

      const adapterError = createAdapterError(originalError, 'canvas');

      expect(adapterError).toBeInstanceOf(AdapterError);
      expect(adapterError.statusCode).toBe(408);
    });
  });

  describe('createValidationError', () => {
    test('should create validation error with field and value', () => {
      const validationError = createValidationError('email', 'invalid-email', 'must be a valid email');

      expect(validationError).toBeInstanceOf(ValidationError);
      expect(validationError.message).toContain('Invalid value for email: invalid-email (must be a valid email)');
      expect(validationError.details.field).toBe('email');
      expect(validationError.details.value).toBe('invalid-email');
      expect(validationError.details.constraint).toBe('must be a valid email');
    });

    test('should create validation error with numeric value', () => {
      const validationError = createValidationError('age', -5, 'must be positive');

      expect(validationError.details.field).toBe('age');
      expect(validationError.details.value).toBe(-5);
      expect(validationError.details.constraint).toBe('must be positive');
    });
  });
});

describe('Error Inheritance Chain', () => {
  test('all custom errors should extend BaseError', () => {
    const errors = [
      DatabaseError,
      DatabaseConnectionError,
      DatabaseQueryError,
      DatabaseTransactionError,
      OAuthError,
      OAuthTokenError,
      OAuthRefreshError,
      OAuthConfigurationError,
      AdapterError,
      APIRateLimitError,
      APIAuthenticationError,
      APINotFoundError,
      NormalizationError,
      ValidationError,
      SyncError,
      SyncConfigurationError,
      SyncTimeoutError,
      SyncConflictError
    ];

    errors.forEach(ErrorClass => {
      const error = new ErrorClass('Test message');
      expect(error).toBeInstanceOf(BaseError);
      expect(error).toBeInstanceOf(ErrorClass);
      expect(error.isOperational).toBe(true);
    });
  });
});