const oauth2 = require('./oauth2');
const logger = require('../utils/logger');
const config = require('../../config');

class MoodleAuth {
  constructor() {
    this.platform = 'moodle';
    this.config = config.oauth.moodle;
  }

  async initiateOAuth(callbackUrl = null) {
    try {
      logger.info('Initiating Moodle OAuth flow');

      const state = oauth2.generateSecureToken(32);
      const redirectUri = callbackUrl || this.config.redirectUri;

      // Store state in session/cache for verification
      // This would typically be stored in Redis or session store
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
      throw new Error('Failed to initiate Moodle OAuth flow');
    }
  }

  async handleOAuthCallback(code, state, storedState) {
    try {
      // Verify state to prevent CSRF attacks
      if (!state || !storedState || state !== storedState) {
        throw new Error('Invalid state parameter - possible CSRF attack');
      }

      logger.info('Handling Moodle OAuth callback');

      const tokenData = await oauth2.exchangeCodeForTokens(
        this.platform,
        code,
        state
      );

      // Get user information from Moodle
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
      throw new Error('Failed to handle Moodle OAuth callback');
    }
  }

  async getUserInfo(accessToken) {
    try {
      const url = `${this.config.baseUrl}/webservice/rest/server.php`;
      const params = new URLSearchParams({
        wstoken: accessToken,
        wsfunction: 'core_user_get_users_by_id',
        moodlewsrestformat: 'json',
        'users[0]': await this.getCurrentUserId(accessToken)
      });

      const response = await fetch(`${url}?${params.toString()}`);
      const data = await response.json();

      if (data.error) {
        throw new Error(`Moodle API error: ${data.error}`);
      }

      const user = data.users?.[0];
      if (!user) {
        throw new Error('No user data returned from Moodle');
      }

      return {
        id: user.id.toString(),
        username: user.username,
        email: user.email,
        firstName: user.firstname,
        lastName: user.lastname,
        fullName: user.fullname,
        profileImageUrl: user.profileimageurl,
        timezone: user.timezone,
        lang: user.lang,
        lastAccess: user.lastaccess ? new Date(user.lastaccess * 1000) : null
      };

    } catch (error) {
      logger.logError(error, { operation: 'getUserInfo', platform: this.platform });
      throw new Error('Failed to fetch Moodle user information');
    }
  }

  async getCurrentUserId(accessToken) {
    try {
      const url = `${this.config.baseUrl}/webservice/rest/server.php`;
      const params = new URLSearchParams({
        wstoken: accessToken,
        wsfunction: 'core_webservice_get_site_info',
        moodlewsrestformat: 'json'
      });

      const response = await fetch(`${url}?${params.toString()}`);
      const data = await response.json();

      if (data.error) {
        throw new Error(`Moodle API error: ${data.error}`);
      }

      return data.userid;

    } catch (error) {
      logger.logError(error, { operation: 'getCurrentUserId', platform: this.platform });
      throw new Error('Failed to fetch current user ID from Moodle');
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
      logger.info('Refreshing Moodle access token');

      const tokenData = await oauth2.refreshAccessToken(
        this.platform,
        refreshToken
      );

      return tokenData;

    } catch (error) {
      logger.logError(error, { operation: 'refreshToken', platform: this.platform });
      throw new Error('Failed to refresh Moodle access token');
    }
  }

  async revokeToken(accessToken) {
    try {
      await oauth2.revokeToken(this.platform, accessToken);
      logger.info('Moodle token revoked successfully');
    } catch (error) {
      logger.logError(error, { operation: 'revokeToken', platform: this.platform });
      throw new Error('Failed to revoke Moodle token');
    }
  }

  async getRequiredPermissions() {
    return [
      'moodle/webservice:core',
      'moodle/grade:export',
      'moodle/user:read',
      'moodle/course:view',
      'moodle/site:config'
    ];
  }

  async checkPermissions(accessToken, requiredPermissions = null) {
    try {
      const permissions = requiredPermissions || await this.getRequiredPermissions();
      const url = `${this.config.baseUrl}/webservice/rest/server.php`;

      const params = new URLSearchParams({
        wstoken: accessToken,
        wsfunction: 'core_webservice_get_site_info',
        moodlewsrestformat: 'json'
      });

      const response = await fetch(`${url}?${params.toString()}`);
      const data = await response.json();

      if (data.error) {
        throw new Error(`Moodle API error: ${data.error}`);
      }

      // Moodle doesn't provide granular permission checking via REST API
      // We can check if the user has basic webservice access
      const hasBasicAccess = data.userid != null && data.username != null;

      return {
        hasPermissions: hasBasicAccess,
        grantedPermissions: hasBasicAccess ? permissions : [],
        missingPermissions: hasBasicAccess ? [] : permissions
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

  // Get Moodle service token for API calls
  async getServiceToken(username, password, service = 'moodle_mobile_app') {
    try {
      const url = `${this.config.baseUrl}/login/token.php`;
      const params = new URLSearchParams({
        username,
        password,
        service
      });

      const response = await fetch(`${url}?${params.toString()}`);
      const data = await response.json();

      if (data.error) {
        throw new Error(`Moodle service token error: ${data.error}`);
      }

      return {
        token: data.token,
        privatetoken: data.privatetoken
      };

    } catch (error) {
      logger.logError(error, { operation: 'getServiceToken', platform: this.platform });
      throw new Error('Failed to obtain Moodle service token');
    }
  }
}

module.exports = new MoodleAuth();