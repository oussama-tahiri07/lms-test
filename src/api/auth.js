const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const jwt = require('jsonwebtoken');
const crypto = require('../utils/crypto');
const logger = require('../utils/logger');
const config = require('../../config');

// Validation middleware
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request parameters',
        details: errors.array()
      },
      timestamp: new Date().toISOString()
    });
  }
  next();
};

// OAuth authorization for Moodle
router.post('/oauth/moodle/authorize',
  [
    body('callbackUrl').optional().isURL().withMessage('Callback URL must be a valid URL')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { callbackUrl } = req.body;

      const moodleAuth = require('../auth/moodle');
      const authResult = await moodleAuth.initiateOAuth(callbackUrl);

      res.json({
        success: true,
        data: authResult,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'moodleAuthorize', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'MOODLE_OAUTH_AUTHORIZE_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// OAuth callback handler for Moodle
router.post('/oauth/moodle/callback',
  [
    body('code').notEmpty().withMessage('Authorization code is required'),
    body('state').notEmpty().withMessage('State is required')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { code, state } = req.body;

      const moodleAuth = require('../auth/moodle');
      const result = await moodleAuth.handleOAuthCallback(code, state, state);

      // Generate JWT token for the session
      const token = jwt.sign(
        {
          userId: result.userInfo.id,
          platform: 'moodle',
          email: result.userInfo.email,
          name: `${result.userInfo.firstName} ${result.userInfo.lastName}`
        },
        config.jwt.secret,
        { expiresIn: config.jwt.expiresIn }
      );

      res.json({
        success: true,
        data: {
          token,
          refreshToken: result.tokenData.refresh_token,
          expiresIn: config.jwt.expiresIn,
          user: result.userInfo,
          platform: 'moodle'
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'moodleCallback', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'MOODLE_OAUTH_CALLBACK_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// OAuth authorization for Canvas
router.post('/oauth/canvas/authorize',
  [
    body('callbackUrl').optional().isURL().withMessage('Callback URL must be a valid URL')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { callbackUrl } = req.body;

      const canvasAuth = require('../auth/canvas');
      const authResult = await canvasAuth.initiateOAuth(callbackUrl);

      res.json({
        success: true,
        data: authResult,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'canvasAuthorize', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'CANVAS_OAUTH_AUTHORIZE_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// OAuth callback handler for Canvas
router.post('/oauth/canvas/callback',
  [
    body('code').notEmpty().withMessage('Authorization code is required'),
    body('state').notEmpty().withMessage('State is required')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { code, state } = req.body;

      const canvasAuth = require('../auth/canvas');
      const result = await canvasAuth.handleOAuthCallback(code, state, state);

      // Generate JWT token for the session
      const token = jwt.sign(
        {
          userId: result.userInfo.id,
          platform: 'canvas',
          email: result.userInfo.email,
          name: `${result.userInfo.firstName} ${result.userInfo.lastName}`
        },
        config.jwt.secret,
        { expiresIn: config.jwt.expiresIn }
      );

      res.json({
        success: true,
        data: {
          token,
          refreshToken: result.tokenData.refresh_token,
          expiresIn: config.jwt.expiresIn,
          user: result.userInfo,
          platform: 'canvas'
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'canvasCallback', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'CANVAS_OAUTH_CALLBACK_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Refresh access token
router.post('/refresh',
  [
    body('refreshToken').notEmpty().withMessage('Refresh token is required'),
    body('platform').isIn(['moodle', 'canvas']).withMessage('Platform must be moodle or canvas')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { refreshToken, platform } = req.body;

      let tokenData;
      if (platform === 'moodle') {
        const moodleAuth = require('../auth/moodle');
        tokenData = await moodleAuth.refreshToken(refreshToken);
      } else if (platform === 'canvas') {
        const canvasAuth = require('../auth/canvas');
        tokenData = await canvasAuth.refreshToken(refreshToken);
      }

      // Generate new JWT token
      const token = jwt.sign(
        {
          userId: 'refreshed',
          platform,
          timestamp: new Date().toISOString()
        },
        config.jwt.secret,
        { expiresIn: config.jwt.expiresIn }
      );

      res.json({
        success: true,
        data: {
          token,
          refreshToken: tokenData.refresh_token,
          expiresIn: config.jwt.expiresIn,
          platform
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'refreshToken', body: req.body });

      res.status(401).json({
        success: false,
        error: {
          code: 'TOKEN_REFRESH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Revoke token
router.post('/revoke',
  [
    body('token').notEmpty().withMessage('Access token is required'),
    body('platform').isIn(['moodle', 'canvas']).withMessage('Platform must be moodle or canvas')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token, platform } = req.body;

      if (platform === 'moodle') {
        const moodleAuth = require('../auth/moodle');
        await moodleAuth.revokeToken(token);
      } else if (platform === 'canvas') {
        const canvasAuth = require('../auth/canvas');
        await canvasAuth.revokeToken(token);
      }

      res.json({
        success: true,
        data: {
          message: 'Token revoked successfully'
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'revokeToken', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'TOKEN_REVOKE_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Validate token
router.get('/validate',
  [
    query('token').notEmpty().withMessage('Access token is required'),
    query('platform').optional().isIn(['moodle', 'canvas']).withMessage('Platform must be moodle or canvas')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { token, platform } = req.query;

      let isValid = false;
      if (platform === 'moodle') {
        const moodleAuth = require('../auth/moodle');
        isValid = await moodleAuth.validateToken(token);
      } else if (platform === 'canvas') {
        const canvasAuth = require('../auth/canvas');
        isValid = await canvasAuth.validateToken(token);
      } else {
        // Try to validate as JWT token
        try {
          jwt.verify(token, config.jwt.secret);
          isValid = true;
        } catch (jwtError) {
          isValid = false;
        }
      }

      res.json({
        success: true,
        data: {
          valid: isValid,
          platform
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'validateToken', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'TOKEN_VALIDATION_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;