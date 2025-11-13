const crypto = require('crypto');
const config = require('../../config');
const logger = require('./logger');

class CryptoUtils {
  constructor() {
    this.algorithm = 'aes-256-gcm';
    this.keyLength = 32;
    this.ivLength = 16;
    this.tagLength = 16;

    if (!config.security.encryptionKey) {
      throw new Error('Encryption key is required');
    }

    this.key = Buffer.from(config.security.encryptionKey, 'utf8');

    if (this.key.length !== this.keyLength) {
      throw new Error(`Encryption key must be exactly ${this.keyLength} characters`);
    }
  }

  encrypt(text) {
    try {
      if (!text) {
        return null;
      }

      const iv = crypto.randomBytes(this.ivLength);
      const cipher = crypto.createCipher(this.algorithm, this.key);
      cipher.setAAD(Buffer.from('lms-connector', 'utf8'));

      let encrypted = cipher.update(text, 'utf8', 'hex');
      encrypted += cipher.final('hex');

      const tag = cipher.getAuthTag();

      return {
        encrypted,
        iv: iv.toString('hex'),
        tag: tag.toString('hex')
      };
    } catch (error) {
      logger.logError(error, { operation: 'encrypt' });
      throw new Error('Encryption failed');
    }
  }

  decrypt(encryptedData) {
    try {
      if (!encryptedData || !encryptedData.encrypted || !encryptedData.iv || !encryptedData.tag) {
        throw new Error('Invalid encrypted data format');
      }

      const decipher = crypto.createDecipher(this.algorithm, this.key);
      decipher.setAAD(Buffer.from('lms-connector', 'utf8'));
      decipher.setAuthTag(Buffer.from(encryptedData.tag, 'hex'));

      let decrypted = decipher.update(encryptedData.encrypted, 'hex', 'utf8');
      decrypted += decipher.final('utf8');

      return decrypted;
    } catch (error) {
      logger.logError(error, { operation: 'decrypt' });
      throw new Error('Decryption failed');
    }
  }

  encryptOAuthToken(token) {
    try {
      const tokenString = JSON.stringify(token);
      return this.encrypt(tokenString);
    } catch (error) {
      logger.logError(error, { operation: 'encryptOAuthToken' });
      throw new Error('OAuth token encryption failed');
    }
  }

  decryptOAuthToken(encryptedToken) {
    try {
      const tokenString = this.decrypt(encryptedToken);
      return JSON.parse(tokenString);
    } catch (error) {
      logger.logError(error, { operation: 'decryptOAuthToken' });
      throw new Error('OAuth token decryption failed');
    }
  }

  hashPassword(password) {
    return new Promise((resolve, reject) => {
      const bcrypt = require('bcryptjs');
      bcrypt.hash(password, config.security.bcryptRounds, (err, hash) => {
        if (err) {
          logger.logError(err, { operation: 'hashPassword' });
          reject(new Error('Password hashing failed'));
        } else {
          resolve(hash);
        }
      });
    });
  }

  comparePassword(password, hash) {
    return new Promise((resolve, reject) => {
      const bcrypt = require('bcryptjs');
      bcrypt.compare(password, hash, (err, result) => {
        if (err) {
          logger.logError(err, { operation: 'comparePassword' });
          reject(new Error('Password comparison failed'));
        } else {
          resolve(result);
        }
      });
    });
  }

  generateSecureToken(length = 32) {
    return crypto.randomBytes(length).toString('hex');
  }

  generateUUID() {
    return crypto.randomUUID();
  }

  createHash(data, algorithm = 'sha256') {
    return crypto.createHash(algorithm).update(data).digest('hex');
  }

  createHMAC(data, key, algorithm = 'sha256') {
    return crypto.createHmac(algorithm, key).update(data).digest('hex');
  }

  verifyHMAC(data, key, signature, algorithm = 'sha256') {
    const expectedSignature = this.createHMAC(data, key, algorithm);
    return crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex')
    );
  }
}

module.exports = new CryptoUtils();