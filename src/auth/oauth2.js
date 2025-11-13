const axios = require('axios');
const crypto = require('./crypto');
const logger = require('../utils/logger');
const config = require('../../config');

class OAuth2Manager {
  constructor() {
    this.tokenCache = new Map();
    this.refreshIntervals = new Map();
  }

  async generateAuthorizationUrl(platform, state = null) {
    try {
      const platformConfig = config.oauth[platform];
      if (!platformConfig) {
        throw new Error(`No configuration found for platform: ${platform}`);
      }

      if (!state) {
        state = crypto.generateSecureToken(32);
      }

      let authUrl;

      if (platform === 'moodle') {
        authUrl = await this.generateMoodleAuthUrl(platformConfig, state);
      } else if (platform === 'canvas') {
        authUrl = await this.generateCanvasAuthUrl(platformConfig, state);
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }

      return {
        authUrl,
        state
      };

    } catch (error) {
      logger.logError(error, { platform, operation: 'generateAuthorizationUrl' });
      throw error;
    }
  }

  async generateMoodleAuthUrl(config, state) {
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      redirect_uri: config.redirectUri,
      state: state,
      scope: config.scopes.join(' '),
      code_challenge: this.generateCodeChallenge(state),
      code_challenge_method: 'S256'
    });

    return `${config.baseUrl}/local/oauth/login.php?${params.toString()}`;
  }

  async generateCanvasAuthUrl(config, state) {
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      redirect_uri: config.redirectUri,
      state: state,
      scope: config.scopes.join(' ')
    });

    return `${config.baseUrl}/login/oauth2/auth?${params.toString()}`;
  }

  async exchangeCodeForTokens(platform, code, state) {
    try {
      const platformConfig = config.oauth[platform];
      if (!platformConfig) {
        throw new Error(`No configuration found for platform: ${platform}`);
      }

      let tokenResponse;

      if (platform === 'moodle') {
        tokenResponse = await this.exchangeMoodleCode(platformConfig, code, state);
      } else if (platform === 'canvas') {
        tokenResponse = await this.exchangeCanvasCode(platformConfig, code);
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }

      const tokenData = {
        access_token: tokenResponse.access_token,
        refresh_token: tokenResponse.refresh_token,
        token_type: tokenResponse.token_type || 'Bearer',
        expires_at: new Date(Date.now() + (tokenResponse.expires_in * 1000)),
        scope: tokenResponse.scope,
        platform: platform
      };

      // Cache the token
      this.cacheToken(platform, tokenData);

      return tokenData;

    } catch (error) {
      logger.logError(error, { platform, operation: 'exchangeCodeForTokens' });
      throw new Error('Token exchange failed');
    }
  }

  async exchangeMoodleCode(config, code, state) {
    const response = await axios.post(`${config.baseUrl}/local/oauth/token.php`, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: config.redirectUri,
      code_verifier: state
    }, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    return response.data;
  }

  async exchangeCanvasCode(config, code) {
    const response = await axios.post(`${config.baseUrl}/login/oauth2/token`, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: config.redirectUri
    }, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    return response.data;
  }

  async refreshAccessToken(platform, refreshToken) {
    try {
      const platformConfig = config.oauth[platform];
      if (!platformConfig) {
        throw new Error(`No configuration found for platform: ${platform}`);
      }

      let refreshResponse;

      if (platform === 'moodle') {
        refreshResponse = await this.refreshMoodleToken(platformConfig, refreshToken);
      } else if (platform === 'canvas') {
        refreshResponse = await this.refreshCanvasToken(platformConfig, refreshToken);
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }

      const tokenData = {
        access_token: refreshResponse.access_token,
        refresh_token: refreshResponse.refresh_token || refreshToken,
        token_type: refreshResponse.token_type || 'Bearer',
        expires_at: new Date(Date.now() + (refreshResponse.expires_in * 1000)),
        scope: refreshResponse.scope,
        platform: platform
      };

      // Update cache
      this.cacheToken(platform, tokenData);

      return tokenData;

    } catch (error) {
      logger.logError(error, { platform, operation: 'refreshAccessToken' });
      throw new Error('Token refresh failed');
    }
  }

  async refreshMoodleToken(config, refreshToken) {
    const response = await axios.post(`${config.baseUrl}/local/oauth/token.php`, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    }, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    return response.data;
  }

  async refreshCanvasToken(config, refreshToken) {
    const response = await axios.post(`${config.baseUrl}/login/oauth2/token`, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    }, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });

    return response.data;
  }

  cacheToken(platform, tokenData) {
    const cacheKey = platform;
    this.tokenCache.set(cacheKey, tokenData);

    // Schedule automatic refresh 5 minutes before expiry
    this.scheduleTokenRefresh(platform, tokenData);
  }

  scheduleTokenRefresh(platform, tokenData) {
    const cacheKey = platform;

    // Clear any existing refresh interval
    if (this.refreshIntervals.has(cacheKey)) {
      clearTimeout(this.refreshIntervals.get(cacheKey));
    }

    if (!tokenData.refresh_token) {
      logger.warn(`No refresh token available for ${platform}, auto-refresh disabled`);
      return;
    }

    const expiryTime = new Date(tokenData.expires_at);
    const refreshTime = new Date(expiryTime.getTime() - (5 * 60 * 1000)); // 5 minutes before expiry
    const delayMs = refreshTime.getTime() - Date.now();

    if (delayMs > 0) {
      const timeoutId = setTimeout(async () => {
        try {
          logger.info(`Auto-refreshing token for ${platform}`);
          await this.refreshAccessToken(platform, tokenData.refresh_token);
        } catch (error) {
          logger.logError(error, { platform, operation: 'autoTokenRefresh' });
        }
      }, delayMs);

      this.refreshIntervals.set(cacheKey, timeoutId);
    }
  }

  getCachedToken(platform) {
    const cacheKey = platform;
    const tokenData = this.tokenCache.get(cacheKey);

    if (!tokenData) {
      return null;
    }

    // Check if token is expired
    if (new Date() >= new Date(tokenData.expires_at)) {
      logger.warn(`Token for ${platform} has expired`);
      this.tokenCache.delete(cacheKey);
      return null;
    }

    // Check if token will expire within 5 minutes
    const fiveMinutesFromNow = new Date(Date.now() + (5 * 60 * 1000));
    if (new Date(tokenData.expires_at) <= fiveMinutesFromNow) {
      logger.info(`Token for ${platform} will expire soon, scheduling refresh`);

      // Trigger refresh if not already scheduled
      if (!this.refreshIntervals.has(cacheKey)) {
        this.scheduleTokenRefresh(platform, tokenData);
      }
    }

    return tokenData;
  }

  async getValidToken(platform, refreshToken) {
    // Try to get from cache first
    const cachedToken = this.getCachedToken(platform);
    if (cachedToken) {
      return cachedToken;
    }

    // If no cached token and refresh token is available, refresh
    if (refreshToken) {
      try {
        return await this.refreshAccessToken(platform, refreshToken);
      } catch (error) {
        logger.logError(error, { platform, operation: 'getValidToken' });
        throw error;
      }
    }

    throw new Error(`No valid token available for platform: ${platform}`);
  }

  clearTokenCache(platform = null) {
    if (platform) {
      const cacheKey = platform;
      this.tokenCache.delete(cacheKey);

      if (this.refreshIntervals.has(cacheKey)) {
        clearTimeout(this.refreshIntervals.get(cacheKey));
        this.refreshIntervals.delete(cacheKey);
      }
    } else {
      // Clear all tokens
      this.tokenCache.clear();
      this.refreshIntervals.forEach(timeoutId => clearTimeout(timeoutId));
      this.refreshIntervals.clear();
    }
  }

  generateCodeChallenge(verifier) {
    const hash = crypto.createHash('sha256').update(verifier).digest('base64url');
    return hash;
  }

  async revokeToken(platform, accessToken) {
    try {
      const platformConfig = config.oauth[platform];
      if (!platformConfig) {
        throw new Error(`No configuration found for platform: ${platform}`);
      }

      let revokeUrl;
      if (platform === 'moodle') {
        revokeUrl = `${platformConfig.baseUrl}/local/oauth/revoke.php`;
      } else if (platform === 'canvas') {
        revokeUrl = `${platformConfig.baseUrl}/login/oauth2/revoke`;
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }

      await axios.post(revokeUrl, {
        token: accessToken
      }, {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      });

      this.clearTokenCache(platform);
      logger.info(`Token revoked for platform: ${platform}`);

    } catch (error) {
      logger.logError(error, { platform, operation: 'revokeToken' });
      throw new Error('Token revocation failed');
    }
  }

  // Helper method to make authenticated API requests
  async makeAuthenticatedRequest(platform, url, options = {}, refreshToken = null) {
    const tokenData = await this.getValidToken(platform, refreshToken);

    const defaultOptions = {
      headers: {
        'Authorization': `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      }
    };

    const mergedOptions = {
      ...defaultOptions,
      ...options,
      headers: {
        ...defaultOptions.headers,
        ...options.headers
      }
    };

    try {
      const response = await axios(url, mergedOptions);
      return response.data;
    } catch (error) {
      if (error.response?.status === 401 && refreshToken) {
        // Token might be expired, try refresh once more
        try {
          const newTokenData = await this.refreshAccessToken(platform, refreshToken);
          mergedOptions.headers.Authorization = `Bearer ${newTokenData.access_token}`;
          const response = await axios(url, mergedOptions);
          return response.data;
        } catch (refreshError) {
          logger.logError(refreshError, { platform, url, operation: 'makeAuthenticatedRequest' });
          throw refreshError;
        }
      }
      throw error;
    }
  }
}

module.exports = new OAuth2Manager();