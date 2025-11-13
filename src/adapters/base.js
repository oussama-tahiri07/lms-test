const logger = require('../utils/logger');
const _pLimit = require('p-limit');
const pLimit = (typeof _pLimit === 'function') ? _pLimit : (_pLimit && _pLimit.default) || _pLimit;

class BaseAdapter {
  constructor(platform, config) {
    this.platform = platform;
    this.config = config;
    this.requestQueue = pLimit(5); // Limit concurrent API requests
  }

  async makeRequest(url, options = {}, accessToken) {
    return this.requestQueue(async () => {
      const startTime = Date.now();

      try {
        const defaultOptions = {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'User-Agent': 'LMS-Connector/1.0'
          },
          timeout: 30000 // 30 second timeout
        };

        const mergedOptions = {
          ...defaultOptions,
          ...options,
          headers: {
            ...defaultOptions.headers,
            ...options.headers
          }
        };

        const response = await fetch(url, mergedOptions);
        const duration = Date.now() - startTime;

        logger.logApi('info', `API request completed`, {
          platform: this.platform,
          url,
          method: options.method || 'GET',
          status: response.status,
          duration: `${duration}ms`
        });

        if (!response.ok) {
          throw new AdapterError(
            `API request failed: ${response.status} ${response.statusText}`,
            response.status,
            { url, method: options.method || 'GET' }
          );
        }

        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          return await response.json();
        } else {
          return await response.text();
        }

      } catch (error) {
        const duration = Date.now() - startTime;

        logger.logApi('error', `API request failed`, {
          platform: this.platform,
          url,
          method: options.method || 'GET',
          duration: `${duration}ms`,
          error: error.message
        });

        if (error instanceof AdapterError) {
          throw error;
        }

        throw new AdapterError(
          `Network request failed: ${error.message}`,
          0,
          { url, method: options.method || 'GET', originalError: error }
        );
      }
    });
  }

  async handlePaginatedRequest(url, options = {}, accessToken, dataKey = null) {
    const allData = [];
    let currentPage = 1;
    let hasMore = true;

    while (hasMore) {
      try {
        const paginatedUrl = this.buildPaginatedUrl(url, currentPage, options);
        const response = await this.makeRequest(paginatedUrl, options, accessToken);

        let pageData;
        if (dataKey && response[dataKey]) {
          pageData = response[dataKey];
        } else if (Array.isArray(response)) {
          pageData = response;
        } else {
          // Some APIs return different structures
          pageData = response.data || response.results || response;
        }

        if (Array.isArray(pageData)) {
          allData.push(...pageData);
          hasMore = pageData.length > 0 && pageData.length >= this.getPageSize();
        } else {
          allData.push(pageData);
          hasMore = false;
        }

        currentPage++;

        // Add small delay between pages to be respectful of API limits
        if (hasMore) {
          await this.delay(100);
        }

      } catch (error) {
        logger.logError(error, {
          platform: this.platform,
          operation: 'handlePaginatedRequest',
          url,
          currentPage
        });

        // For pagination errors, we'll stop pagination but return what we have
        if (error.status === 401 || error.status === 403) {
          throw error;
        }

        hasMore = false;
      }
    }

    return allData;
  }

  buildPaginatedUrl(baseUrl, page, options = {}) {
    const url = new URL(baseUrl);
    const pageSize = this.getPageSize();

    // This should be overridden by platform-specific adapters
    url.searchParams.set('page', page);
    url.searchParams.set('per_page', pageSize);

    return url.toString();
  }

  getPageSize() {
    // Default page size, can be overridden by platform adapters
    return 100;
  }

  async delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async retryRequest(fn, maxRetries = 3, baseDelay = 1000) {
    let lastError;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;

        // Don't retry on certain error types
        if (error.status === 401 || error.status === 403 || error.status === 404) {
          throw error;
        }

        // Exponential backoff with jitter
        const delay = baseDelay * Math.pow(2, attempt - 1) + Math.random() * 1000;

        logger.logApi('warn', `Request attempt ${attempt} failed, retrying in ${delay}ms`, {
          platform: this.platform,
          error: error.message,
          attempt,
          maxRetries
        });

        if (attempt < maxRetries) {
          await this.delay(delay);
        }
      }
    }

    throw lastError;
  }

  async extractData(options = {}, accessToken) {
    throw new Error('extractData method must be implemented by platform adapter');
  }

  async getGrades(options = {}, accessToken) {
    throw new Error('getGrades method must be implemented by platform adapter');
  }

  async getStudents(options = {}, accessToken) {
    throw new Error('getStudents method must be implemented by platform adapter');
  }

  async getCourses(options = {}, accessToken) {
    throw new Error('getCourses method must be implemented by platform adapter');
  }

  async getSubmissions(options = {}, accessToken) {
    throw new Error('getSubmissions method must be implemented by platform adapter');
  }

  async getAttendance(options = {}, accessToken) {
    throw new Error('getAttendance method must be implemented by platform adapter');
  }

  normalizeData(rawData) {
    throw new Error('normalizeData method must be implemented by platform adapter');
  }

  validateConfiguration() {
    if (!this.config) {
      throw new Error(`Configuration required for ${this.platform} adapter`);
    }

    const requiredFields = this.getRequiredConfigFields();
    const missingFields = requiredFields.filter(field => !this.config[field]);

    if (missingFields.length > 0) {
      throw new Error(
        `Missing required configuration fields for ${this.platform}: ${missingFields.join(', ')}`
      );
    }
  }

  getRequiredConfigFields() {
    return ['baseUrl'];
  }

  getRateLimitInfo() {
    return {
      requestsPerSecond: 10,
      requestsPerMinute: 600,
      burstLimit: 20
    };
  }

  async healthCheck(accessToken) {
    try {
      const healthUrl = this.getHealthCheckUrl();
      await this.makeRequest(healthUrl, { method: 'GET' }, accessToken);
      return { status: 'healthy', platform: this.platform };
    } catch (error) {
      return {
        status: 'unhealthy',
        platform: this.platform,
        error: error.message
      };
    }
  }

  getHealthCheckUrl() {
    // Default health check endpoint, can be overridden
    return `${this.config.baseUrl}/api/v1/ping`;
  }
}

class AdapterError extends Error {
  constructor(message, status = 0, details = {}) {
    super(message);
    this.name = 'AdapterError';
    this.status = status;
    this.details = details;
    this.platform = details.platform || 'unknown';
  }
}

module.exports = {
  BaseAdapter,
  AdapterError
};