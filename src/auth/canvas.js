const oauth2 = require('./oauth2');
const logger = require('../utils/logger');
const config = require('../../config');

class CanvasAuth {
  constructor() {
    this.platform = 'canvas';
    this.config = config.oauth.canvas;
  }

  async initiateOAuth(callbackUrl = null) {
    try {
      logger.info('Initiating Canvas OAuth flow');

      const state = oauth2.generateSecureToken(32);
      const redirectUri = callbackUrl || this.config.redirectUri;

      // Store state in session/cache for verification
      const authData = {
        state,
        redirectUri,
        timestamp: new Date().toISOString()
      };

      const authUrl = await oauth2.generateAuthorizationUrl(
        this.platform,
        state
      );

      return {
        authUrl,
        state,
        authData
      };

    } catch (error) {
      logger.logError(error, { operation: 'initiateOAuth', platform: this.platform });
      throw new Error('Failed to initiate Canvas OAuth flow');
    }
  }

  async handleOAuthCallback(code, state, storedState) {
    try {
      // Verify state to prevent CSRF attacks
      if (!state || !storedState || state !== storedState) {
        throw new Error('Invalid state parameter - possible CSRF attack');
      }

      logger.info('Handling Canvas OAuth callback');

      const tokenData = await oauth2.exchangeCodeForTokens(
        this.platform,
        code,
        state
      );

      // Get user information from Canvas
      const userInfo = await this.getUserInfo(tokenData.access_token);

      return {
        tokenData,
        userInfo,
        platform: this.platform
      };

    } catch (error) {
      logger.logError(error, {
        operation: 'handleOAuthCallback',
        platform: this.platform,
        code: code ? 'provided' : 'missing',
        state: state ? 'provided' : 'missing'
      });
      throw new Error('Failed to handle Canvas OAuth callback');
    }
  }

  async getUserInfo(accessToken) {
    try {
      const url = `${this.config.baseUrl}/api/v1/users/self`;

      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Canvas API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      return {
        id: data.id.toString(),
        username: data.login_id || data.email,
        email: data.email,
        firstName: data.name?.split(' ')[0] || '',
        lastName: data.name?.split(' ').slice(1).join(' ') || '',
        fullName: data.name,
        profileImageUrl: data.avatar_url,
        timezone: data.time_zone,
        locale: data.locale,
        lastLogin: data.last_login ? new Date(data.last_login) : null,
        sisUserId: data.sis_user_id,
        integrationId: data.integration_id
      };

    } catch (error) {
      logger.logError(error, { operation: 'getUserInfo', platform: this.platform });
      throw new Error('Failed to fetch Canvas user information');
    }
  }

  async validateToken(accessToken) {
    try {
      const userInfo = await this.getUserInfo(accessToken);
      return userInfo != null;
    } catch (error) {
      logger.logError(error, { operation: 'validateToken', platform: this.platform });
      return false;
    }
  }

  async refreshToken(refreshToken) {
    try {
      logger.info('Refreshing Canvas access token');

      const tokenData = await oauth2.refreshAccessToken(
        this.platform,
        refreshToken
      );

      return tokenData;

    } catch (error) {
      logger.logError(error, { operation: 'refreshToken', platform: this.platform });
      throw new Error('Failed to refresh Canvas access token');
    }
  }

  async revokeToken(accessToken) {
    try {
      await oauth2.revokeToken(this.platform, accessToken);
      logger.info('Canvas token revoked successfully');
    } catch (error) {
      logger.logError(error, { operation: 'revokeToken', platform: this.platform });
      throw new Error('Failed to revoke Canvas token');
    }
  }

  async getRequiredPermissions() {
    return [
      'url:GET|/api/v1/courses',
      'url:GET|/api/v1/users',
      'url:GET|/api/v1/assignments',
      'url:GET|/api/v1/submissions',
      'url:GET|/api/v1/enrollments',
      'url:GET|/api/v1/sections'
    ];
  }

  async checkPermissions(accessToken, requiredPermissions = null) {
    try {
      const permissions = requiredPermissions || await this.getRequiredPermissions();

      // Check each permission by making a test API call
      const grantedPermissions = [];
      const missingPermissions = [];

      for (const permission of permissions) {
        try {
          const [, method, endpoint] = permission.match(/^url:(\w+)\|(.+)$/);
          const url = `${this.config.baseUrl}${endpoint}`;

          const options = {
            method: method.toLowerCase() === 'get' ? 'GET' : 'POST',
            headers: {
              'Authorization': `Bearer ${accessToken}`,
              'Accept': 'application/json'
            }
          };

          const response = await fetch(url, options);

          if (response.ok || response.status === 404) { // 404 means endpoint exists but no data
            grantedPermissions.push(permission);
          } else if (response.status === 401 || response.status === 403) {
            missingPermissions.push(permission);
          } else {
            // Other status codes might indicate the permission is granted
            grantedPermissions.push(permission);
          }
        } catch (error) {
          missingPermissions.push(permission);
        }
      }

      const hasPermissions = missingPermissions.length === 0;

      return {
        hasPermissions,
        grantedPermissions,
        missingPermissions
      };

    } catch (error) {
      logger.logError(error, { operation: 'checkPermissions', platform: this.platform });
      return {
        hasPermissions: false,
        grantedPermissions: [],
        missingPermissions: requiredPermissions || await this.getRequiredPermissions()
      };
    }
  }

  // Get Canvas courses for the authenticated user
  async getUserCourses(accessToken, enrollmentState = 'active') {
    try {
      const url = `${this.config.baseUrl}/api/v1/courses`;
      const params = new URLSearchParams({
        enrollment_state: enrollmentState,
        include: ['teachers', 'term', 'total_students']
      });

      const response = await fetch(`${url}?${params.toString()}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Canvas API error: ${response.status} ${response.statusText}`);
      }

      return await response.json();

    } catch (error) {
      logger.logError(error, { operation: 'getUserCourses', platform: this.platform });
      throw new Error('Failed to fetch Canvas user courses');
    }
  }

  // Get Canvas user enrollments
  async getUserEnrollments(accessToken, userId = 'self') {
    try {
      const url = `${this.config.baseUrl}/api/v1/users/${userId}/enrollments`;
      const params = new URLSearchParams({
        include: ['course', 'section', 'user']
      });

      const response = await fetch(`${url}?${params.toString()}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Canvas API error: ${response.status} ${response.statusText}`);
      }

      return await response.json();

    } catch (error) {
      logger.logError(error, { operation: 'getUserEnrollments', platform: this.platform });
      throw new Error('Failed to fetch Canvas user enrollments');
    }
  }

  // Get account information
  async getAccountInfo(accessToken, accountId = 'self') {
    try {
      const url = `${this.config.baseUrl}/api/v1/accounts/${accountId}`;

      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Canvas API error: ${response.status} ${response.statusText}`);
      }

      return await response.json();

    } catch (error) {
      logger.logError(error, { operation: 'getAccountInfo', platform: this.platform });
      throw new Error('Failed to fetch Canvas account information');
    }
  }
}

module.exports = new CanvasAuth();