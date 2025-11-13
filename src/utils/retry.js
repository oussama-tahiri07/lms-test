const logger = require('./logger');
const { RetryError, TimeoutError } = require('./errors');

class RetryStrategy {
  constructor(options = {}) {
    this.maxAttempts = options.maxAttempts || 3;
    this.baseDelay = options.baseDelay || 1000; // 1 second
    this.maxDelay = options.maxDelay || 30000; // 30 seconds
    this.backoffFactor = options.backoffFactor || 2;
    this.jitter = options.jitter !== false; // Add randomness to prevent thundering herd
    this.retryCondition = options.retryCondition || this.defaultRetryCondition;
    this.onRetry = options.onRetry || null;
    this.timeout = options.timeout || null;
  }

  defaultRetryCondition(error) {
    // Don't retry on operational errors (like validation errors)
    if (error.isOperational && error.statusCode && error.statusCode < 500) {
      return false;
    }

    // Retry on network errors, timeouts, and server errors
    if (error.code === 'ECONNRESET' ||
        error.code === 'ECONNREFUSED' ||
        error.code === 'ETIMEDOUT' ||
        error.code === 'ENOTFOUND') {
      return true;
    }

    // Retry on 5xx server errors
    if (error.statusCode && error.statusCode >= 500 && error.statusCode < 600) {
      return true;
    }

    // Retry on 429 rate limit errors
    if (error.statusCode === 429) {
      return true;
    }

    // Default to not retry
    return false;
  }

  async execute(operation, context = {}) {
    let lastError = null;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        logger.debug(`Executing operation (attempt ${attempt}/${this.maxAttempts})`, {
          operation: operation.name || 'anonymous',
          attempt,
          context
        });

        const result = await this.executeWithTimeout(operation);

        if (attempt > 1) {
          logger.info(`Operation succeeded on attempt ${attempt}`, {
            operation: operation.name || 'anonymous',
            attempt,
            context
          });
        }

        return result;

      } catch (error) {
        lastError = error;

        // Check if we should retry
        if (attempt >= this.maxAttempts || !this.retryCondition(error)) {
          logger.warn(`Operation failed, not retrying`, {
            operation: operation.name || 'anonymous',
            attempt,
            maxAttempts: this.maxAttempts,
            error: error.message,
            willRetry: false,
            context
          });
          break;
        }

        // Calculate delay for next attempt
        const delay = this.calculateDelay(attempt);

        logger.warn(`Operation failed, retrying in ${delay}ms`, {
          operation: operation.name || 'anonymous',
          attempt,
          maxAttempts: this.maxAttempts,
          error: error.message,
          delay,
          nextAttempt: attempt + 1,
          context
        });

        // Call retry callback if provided
        if (this.onRetry) {
          try {
            await this.onRetry(error, attempt, delay, context);
          } catch (callbackError) {
            logger.warn('Retry callback failed', {
              operation: operation.name || 'anonymous',
              callbackError: callbackError.message
            });
          }
        }

        // Wait before next attempt
        await this.delay(delay);
      }
    }

    // All attempts failed
    throw new RetryError(
      `Operation failed after ${this.maxAttempts} attempts: ${lastError.message}`,
      this.maxAttempts,
      this.maxAttempts,
      lastError,
      { context, lastError: lastError.message }
    );
  }

  async executeWithTimeout(operation) {
    if (!this.timeout) {
      return await operation();
    }

    return new Promise(async (resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(new TimeoutError(
          `Operation timed out after ${this.timeout}ms`,
          this.timeout,
          operation.name || 'anonymous'
        ));
      }, this.timeout);

      try {
        const result = await operation();
        clearTimeout(timeoutId);
        resolve(result);
      } catch (error) {
        clearTimeout(timeoutId);
        reject(error);
      }
    });
  }

  calculateDelay(attempt) {
    // Exponential backoff
    let delay = this.baseDelay * Math.pow(this.backoffFactor, attempt - 1);

    // Apply jitter
    if (this.jitter) {
      // Add ±25% randomness
      const jitterRange = delay * 0.25;
      delay = delay + (Math.random() - 0.5) * jitterRange * 2;
    }

    // Cap at maximum delay
    delay = Math.min(delay, this.maxDelay);

    // Ensure minimum delay
    delay = Math.max(delay, 100);

    return Math.floor(delay);
  }

  async delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

class CircuitBreaker {
  constructor(options = {}) {
    this.name = options.name || 'default';
    this.failureThreshold = options.failureThreshold || 5;
    this.recoveryTimeout = options.recoveryTimeout || 60000; // 1 minute
    this.monitoringPeriod = options.monitoringPeriod || 10000; // 10 seconds
    this.expectedRecoveryTime = options.expectedRecoveryTime || 30000; // 30 seconds

    this.state = 'CLOSED'; // CLOSED, OPEN, HALF_OPEN
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = null;
    this.lastSuccessTime = null;
    this.resetTime = null;

    // Monitoring
    this.requestCount = 0;
    this.errorCount = 0;
    this.responseTimeSum = 0;
    this.responseTimeCount = 0;
    this.monitoringStartTime = Date.now();
  }

  async execute(operation, context = {}) {
    this.requestCount++;

    if (this.state === 'OPEN') {
      if (this.shouldAttemptReset()) {
        this.state = 'HALF_OPEN';
        logger.info(`Circuit breaker ${this.name} transitioning to HALF_OPEN`);
      } else {
        const error = new CircuitBreakerError(
          `Circuit breaker is OPEN for ${this.name}`,
          this.name,
          this.state,
          {
            failureCount: this.failureCount,
            timeUntilReset: this.recoveryTimeout - (Date.now() - this.resetTime),
            context
          }
        );
        throw error;
      }
    }

    const startTime = Date.now();

    try {
      const result = await operation();

      const duration = Date.now() - startTime;
      this.onSuccess(duration);

      logger.debug(`Circuit breaker ${this.name} operation succeeded`, {
        state: this.state,
        duration,
        context
      });

      return result;

    } catch (error) {
      const duration = Date.now() - startTime;
      this.onFailure(error, duration);

      logger.warn(`Circuit breaker ${this.name} operation failed`, {
        state: this.state,
        duration,
        error: error.message,
        failureCount: this.failureCount,
        context
      });

      throw error;
    }
  }

  onSuccess(duration) {
    this.lastSuccessTime = Date.now();
    this.successCount++;
    this.responseTimeSum += duration;
    this.responseTimeCount++;

    if (this.state === 'HALF_OPEN') {
      this.reset();
      logger.info(`Circuit breaker ${this.name} reset to CLOSED after successful operation`);
    }
  }

  onFailure(error, duration) {
    this.lastFailureTime = Date.now();
    this.failureCount++;
    this.errorCount++;
    this.responseTimeSum += duration;
    this.responseTimeCount++;

    if (this.state === 'HALF_OPEN') {
      this.trip();
    } else if (this.state === 'CLOSED' && this.failureCount >= this.failureThreshold) {
      this.trip();
    }
  }

  trip() {
    this.state = 'OPEN';
    this.resetTime = Date.now();

    logger.error(`Circuit breaker ${this.name} tripped to OPEN`, {
      failureCount: this.failureCount,
      failureThreshold: this.failureThreshold,
      resetTime: new Date(this.resetTime).toISOString()
    });
  }

  reset() {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = null;
    this.resetTime = null;
  }

  shouldAttemptReset() {
    return Date.now() - this.resetTime >= this.recoveryTimeout;
  }

  getState() {
    const elapsed = Date.now() - this.monitoringStartTime;
    const errorRate = this.requestCount > 0 ? (this.errorCount / this.requestCount) * 100 : 0;
    const averageResponseTime = this.responseTimeCount > 0 ? this.responseTimeSum / this.responseTimeCount : 0;

    return {
      name: this.name,
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      failureThreshold: this.failureThreshold,
      requestCount: this.requestCount,
      errorCount: this.errorCount,
      errorRate: Math.round(errorRate * 100) / 100,
      averageResponseTime: Math.round(averageResponseTime * 100) / 100,
      lastFailureTime: this.lastFailureTime ? new Date(this.lastFailureTime).toISOString() : null,
      lastSuccessTime: this.lastSuccessTime ? new Date(this.lastSuccessTime).toISOString() : null,
      resetTime: this.resetTime ? new Date(this.resetTime).toISOString() : null,
      monitoringDuration: Math.round(elapsed / 1000)
    };
  }

  forceOpen() {
    this.trip();
  }

  forceClose() {
    this.reset();
  }
}

// Predefined retry strategies
const retryStrategies = {
  // Conservative retry strategy for critical operations
  conservative: new RetryStrategy({
    maxAttempts: 3,
    baseDelay: 1000,
    maxDelay: 10000,
    backoffFactor: 2,
    jitter: true
  }),

  // Aggressive retry strategy for non-critical operations
  aggressive: new RetryStrategy({
    maxAttempts: 5,
    baseDelay: 500,
    maxDelay: 5000,
    backoffFactor: 1.5,
    jitter: true
  }),

  // Network operations retry strategy
  network: new RetryStrategy({
    maxAttempts: 7,
    baseDelay: 2000,
    maxDelay: 30000,
    backoffFactor: 2,
    jitter: true,
    timeout: 30000
  }),

  // Database operations retry strategy
  database: new RetryStrategy({
    maxAttempts: 3,
    baseDelay: 1000,
    maxDelay: 5000,
    backoffFactor: 2,
    jitter: false
  }),

  // External API retry strategy
  externalAPI: new RetryStrategy({
    maxAttempts: 4,
    baseDelay: 1500,
    maxDelay: 15000,
    backoffFactor: 2,
    jitter: true,
    timeout: 45000,
    retryCondition: (error) => {
      // Retry on network errors and 5xx, but not on 4xx except 429
      if (error.code === 'ECONNRESET' ||
          error.code === 'ECONNREFUSED' ||
          error.code === 'ETIMEDOUT' ||
          error.code === 'ENOTFOUND') {
        return true;
      }
      return (error.statusCode >= 500 && error.statusCode < 600) || error.statusCode === 429;
    }
  })
};

// Retry decorator
function withRetry(options = {}) {
  const retryStrategy = new RetryStrategy(options);

  return function(target, propertyKey, descriptor) {
    const originalMethod = descriptor.value;

    descriptor.value = async function(...args) {
      return await retryStrategy.execute(
        () => originalMethod.apply(this, args),
        { method: propertyKey, args }
      );
    };

    return descriptor;
  };
}

// Circuit breaker decorator
function withCircuitBreaker(options = {}) {
  const circuitBreaker = new CircuitBreaker(options);

  return function(target, propertyKey, descriptor) {
    const originalMethod = descriptor.value;

    descriptor.value = async function(...args) {
      return await circuitBreaker.execute(
        () => originalMethod.apply(this, args),
        { method: propertyKey, args }
      );
    };

    return descriptor;
  };
}

module.exports = {
  RetryStrategy,
  CircuitBreaker,
  retryStrategies,
  withRetry,
  withCircuitBreaker
};