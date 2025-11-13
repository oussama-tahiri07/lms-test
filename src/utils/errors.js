const logger = require('./logger');

class BaseError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.timestamp = new Date().toISOString();
    this.isOperational = true;

    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      statusCode: this.statusCode,
      code: this.code,
      details: this.details,
      timestamp: this.timestamp,
      stack: this.stack
    };
  }
}

// Database Errors
class DatabaseError extends BaseError {
  constructor(message, details = {}) {
    super(message, 500, 'DATABASE_ERROR', details);
  }
}

class DatabaseConnectionError extends DatabaseError {
  constructor(message = 'Database connection failed', details = {}) {
    super(message, { type: 'connection', ...details });
  }
}

class DatabaseQueryError extends DatabaseError {
  constructor(message, query = null, details = {}) {
    super(message, { type: 'query', query, ...details });
  }
}

class DatabaseTransactionError extends DatabaseError {
  constructor(message, details = {}) {
    super(message, { type: 'transaction', ...details });
  }
}

// OAuth Errors
class OAuthError extends BaseError {
  constructor(message, statusCode = 401, code = 'OAUTH_ERROR', details = {}) {
    super(message, statusCode, code, details);
  }
}

class OAuthTokenError extends OAuthError {
  constructor(message, platform = 'unknown', details = {}) {
    super(message, 401, 'OAUTH_TOKEN_ERROR', { platform, ...details });
  }
}

class OAuthRefreshError extends OAuthError {
  constructor(message, platform = 'unknown', details = {}) {
    super(message, 401, 'OAUTH_REFRESH_ERROR', { platform, ...details });
  }
}

class OAuthConfigurationError extends OAuthError {
  constructor(message, platform = 'unknown', details = {}) {
    super(message, 400, 'OAUTH_CONFIGURATION_ERROR', { platform, ...details });
  }
}

// LMS Adapter Errors
class AdapterError extends BaseError {
  constructor(message, statusCode = 502, platform = 'unknown', details = {}) {
    super(message, statusCode, 'ADAPTER_ERROR', { platform, ...details });
  }
}

class APIRateLimitError extends AdapterError {
  constructor(message, platform = 'unknown', retryAfter = null, details = {}) {
    super(message, 429, 'API_RATE_LIMIT_ERROR', { platform, retryAfter, ...details });
  }
}

class APIAuthenticationError extends AdapterError {
  constructor(message, platform = 'unknown', details = {}) {
    super(message, 401, 'API_AUTHENTICATION_ERROR', { platform, ...details });
  }
}

class APINotFoundError extends AdapterError {
  constructor(message, platform = 'unknown', resource = 'unknown', details = {}) {
    super(message, 404, 'API_NOT_FOUND_ERROR', { platform, resource, ...details });
  }
}

// Data Normalization Errors
class NormalizationError extends BaseError {
  constructor(message, platform = 'unknown', dataType = 'unknown', details = {}) {
    super(message, 400, 'NORMALIZATION_ERROR', { platform, dataType, ...details });
  }
}

class ValidationError extends NormalizationError {
  constructor(message, field = 'unknown', value = null, details = {}) {
    super(message, 400, 'VALIDATION_ERROR', { field, value, ...details });
  }
}

// Sync Service Errors
class SyncError extends BaseError {
  constructor(message, platform = 'unknown', syncType = 'unknown', details = {}) {
    super(message, 500, 'SYNC_ERROR', { platform, syncType, ...details });
  }
}

class SyncConfigurationError extends SyncError {
  constructor(message, details = {}) {
    super(message, 400, 'SYNC_CONFIGURATION_ERROR', { ...details });
  }
}

class SyncTimeoutError extends SyncError {
  constructor(message, timeoutMs = null, details = {}) {
    super(message, 408, 'SYNC_TIMEOUT_ERROR', { timeoutMs, ...details });
  }
}

class SyncConflictError extends SyncError {
  constructor(message, conflictingRecords = [], details = {}) {
    super(message, 409, 'SYNC_CONFLICT_ERROR', { conflictingRecords, ...details });
  }
}

// API Errors
class APIError extends BaseError {
  constructor(message, statusCode = 500, code = 'API_ERROR', details = {}) {
    super(message, statusCode, code, details);
  }
}

class ValidationError extends APIError {
  constructor(message, field = 'unknown', value = null, details = {}) {
    super(message, 400, 'VALIDATION_ERROR', { field, value, ...details });
  }
}

class NotFoundError extends APIError {
  constructor(message, resource = 'resource', resourceId = null, details = {}) {
    super(message, 404, 'NOT_FOUND_ERROR', { resource, resourceId, ...details });
  }
}

class UnauthorizedError extends APIError {
  constructor(message = 'Unauthorized', details = {}) {
    super(message, 401, 'UNAUTHORIZED_ERROR', details);
  }
}

class ForbiddenError extends APIError {
  constructor(message = 'Forbidden', details = {}) {
    super(message, 403, 'FORBIDDEN_ERROR', details);
  }
}

class ConflictError extends APIError {
  constructor(message, details = {}) {
    super(message, 409, 'CONFLICT_ERROR', details);
  }
}

class RateLimitError extends APIError {
  constructor(message, retryAfter = null, details = {}) {
    super(message, 429, 'RATE_LIMIT_ERROR', { retryAfter, ...details });
  }
}

// Retry and Circuit Breaker Errors
class RetryError extends BaseError {
  constructor(message, attempt = 1, maxAttempts = 3, originalError = null, details = {}) {
    super(message, 500, 'RETRY_ERROR', { attempt, maxAttempts, originalError: originalError?.message, ...details });
  }
}

class CircuitBreakerError extends BaseError {
  constructor(message, service = 'unknown', state = 'open', details = {}) {
    super(message, 503, 'CIRCUIT_BREAKER_ERROR', { service, state, ...details });
  }
}

class TimeoutError extends BaseError {
  constructor(message, timeoutMs = null, operation = 'unknown', details = {}) {
    super(message, 408, 'TIMEOUT_ERROR', { timeoutMs, operation, ...details });
  }
}

// Configuration Errors
class ConfigurationError extends BaseError {
  constructor(message, configKey = 'unknown', details = {}) {
    super(message, 500, 'CONFIGURATION_ERROR', { configKey, ...details });
  }
}

class EnvironmentError extends ConfigurationError {
  constructor(message, envVar = 'unknown', details = {}) {
    super(message, 500, 'ENVIRONMENT_ERROR', { envVar, ...details });
  }
}

// Security Errors
class SecurityError extends BaseError {
  constructor(message, severity = 'medium', details = {}) {
    super(message, 403, 'SECURITY_ERROR', { severity, ...details });
  }
}

class EncryptionError extends SecurityError {
  constructor(message, operation = 'unknown', details = {}) {
    super(message, 500, 'ENCRYPTION_ERROR', { operation, ...details });
  }
}

// Utility Functions
function isOperationalError(error) {
  if (error instanceof BaseError) {
    return error.isOperational;
  }
  return false;
}

function createDatabaseError(originalError, query = null) {
  logger.logError(originalError, { operation: 'databaseError', query });

  // Handle specific PostgreSQL error codes
  switch (originalError.code) {
    case 'ECONNREFUSED':
      return new DatabaseConnectionError('Database connection refused', { originalError: originalError.message });
    case '28P01': // Invalid authentication
      return new DatabaseConnectionError('Database authentication failed', { originalError: originalError.message });
    case '23505': // Unique violation
      return new DatabaseQueryError('Record already exists', query, { originalError: originalError.message, errorCode: 'UNIQUE_VIOLATION' });
    case '23503': // Foreign key violation
      return new DatabaseQueryError('Foreign key constraint violation', query, { originalError: originalError.message, errorCode: 'FOREIGN_KEY_VIOLATION' });
    case '23502': // Not null violation
      return new DatabaseQueryError('Required field missing', query, { originalError: originalError.message, errorCode: 'NOT_NULL_VIOLATION' });
    case '42P01': // Undefined table
      return new DatabaseQueryError('Table does not exist', query, { originalError: originalError.message, errorCode: 'UNDEFINED_TABLE' });
    case '42703': // Undefined column
      return new DatabaseQueryError('Column does not exist', query, { originalError: originalError.message, errorCode: 'UNDEFINED_COLUMN' });
    default:
      return new DatabaseQueryError(originalError.message, query, { originalError: originalError.message, errorCode: originalError.code });
  }
}

function createAdapterError(originalError, platform = 'unknown', url = null) {
  logger.logError(originalError, { operation: 'adapterError', platform, url });

  if (originalError.response) {
    const status = originalError.response.status;
    const message = originalError.response.data?.message || originalError.message;

    switch (status) {
      case 401:
        return new APIAuthenticationError(message, platform);
      case 403:
        return new ForbiddenError(`Access forbidden for ${platform}`, { platform, url });
      case 404:
        return new APINotFoundError(message, platform, url);
      case 429:
        return new APIRateLimitError(message, platform, originalError.response.headers?.['retry-after']);
      case 500:
      case 502:
      case 503:
        return new AdapterError(`Server error on ${platform}`, 502, platform, { url, originalError: originalError.message });
      default:
        return new AdapterError(message, status, platform, { url, originalError: originalError.message });
    }
  } else if (originalError.code === 'ECONNABORTED') {
    return new TimeoutError(originalError.message, originalError.timeout, platform);
  } else if (originalError.code === 'ENOTFOUND' || originalError.code === 'ECONNREFUSED') {
    return new AdapterError(`Cannot connect to ${platform}`, 502, platform, { url, originalError: originalError.message });
  } else {
    return new AdapterError(originalError.message, 500, platform, { url, originalError: originalError.message });
  }
}

function createValidationError(field, value, constraint) {
  const message = `Invalid value for ${field}: ${value} (${constraint})`;
  return new ValidationError(message, field, value, { constraint });
}

module.exports = {
  // Base Error Class
  BaseError,

  // Database Errors
  DatabaseError,
  DatabaseConnectionError,
  DatabaseQueryError,
  DatabaseTransactionError,

  // OAuth Errors
  OAuthError,
  OAuthTokenError,
  OAuthRefreshError,
  OAuthConfigurationError,

  // LMS Adapter Errors
  AdapterError,
  APIRateLimitError,
  APIAuthenticationError,
  APINotFoundError,

  // Data Normalization Errors
  NormalizationError,
  ValidationError,

  // Sync Service Errors
  SyncError,
  SyncConfigurationError,
  SyncTimeoutError,
  SyncConflictError,

  // API Errors
  APIError,
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  RateLimitError,

  // Retry and Circuit Breaker Errors
  RetryError,
  CircuitBreakerError,
  TimeoutError,

  // Configuration Errors
  ConfigurationError,
  EnvironmentError,

  // Security Errors
  SecurityError,
  EncryptionError,

  // Utility Functions
  isOperationalError,
  createDatabaseError,
  createAdapterError,
  createValidationError
};