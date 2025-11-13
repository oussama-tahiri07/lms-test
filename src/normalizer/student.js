const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');

class StudentNormalizer {
  normalize(rawStudent, platform) {
    try {
      const normalized = {
        id: this.getOrCreateId(rawStudent),
        studentId: this.normalizeStudentId(rawStudent),
        email: this.normalizeEmail(rawStudent),
        firstName: this.normalizeFirstName(rawStudent),
        lastName: this.normalizeLastName(rawStudent),
        externalIds: this.normalizeExternalIds(rawStudent, platform),
        enrollmentDate: this.normalizeEnrollmentDate(rawStudent),
        active: this.normalizeActiveStatus(rawStudent),
        metadata: {
          ...this.extractMetadata(rawStudent),
          platform,
          normalizedAt: new Date().toISOString()
        }
      };

      // Add optional fields if available
      const optionalFields = [
        'middleName', 'profileImageUrl', 'timezone', 'lang',
        'lastAccess', 'phone', 'address', 'dateOfBirth'
      ];

      optionalFields.forEach(field => {
        if (rawStudent[field] !== undefined && rawStudent[field] !== null) {
          normalized[field] = rawStudent[field];
        }
      });

      return this.validateStudent(normalized);

    } catch (error) {
      logger.logSync('warn', `Failed to normalize student: ${error.message}`, {
        platform,
        rawStudent: this.sanitizeForLogging(rawStudent)
      });
      throw new Error(`Student normalization failed: ${error.message}`);
    }
  }

  getOrCreateId(rawStudent) {
    // Prefer existing UUID, otherwise generate one
    return rawStudent.id || uuidv4();
  }

  normalizeStudentId(rawStudent) {
    // Multiple possible field names for student ID
    const possibleFields = ['studentId', 'student_id', 'sisUserId', 'sis_user_id', 'idnumber'];

    for (const field of possibleFields) {
      if (rawStudent[field] && typeof rawStudent[field] === 'string') {
        return rawStudent[field];
      }
    }

    // Fallback to external ID or generate a unique ID
    if (rawStudent.externalIds?.moodle) {
      return rawStudent.externalIds.moodle;
    }
    if (rawStudent.externalIds?.canvas) {
      return rawStudent.externalIds.canvas;
    }

    // Last resort: use external ID or generate
    return rawStudent.externalId || `student_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  normalizeEmail(rawStudent) {
    const email = rawStudent.email;
    if (!email || typeof email !== 'string') {
      throw new Error('Valid email is required for student');
    }
    return email.toLowerCase().trim();
  }

  normalizeFirstName(rawStudent) {
    const possibleFields = ['firstName', 'first_name', 'firstname'];

    for (const field of possibleFields) {
      if (rawStudent[field] && typeof rawStudent[field] === 'string') {
        return rawStudent[field].trim();
      }
    }

    // Try to extract from full name
    if (rawStudent.fullName || rawStudent.fullname || rawStudent.name) {
      const fullName = rawStudent.fullName || rawStudent.fullname || rawStudent.name;
      const parts = fullName.trim().split(/\s+/);
      return parts[0] || 'Unknown';
    }

    throw new Error('Valid first name is required for student');
  }

  normalizeLastName(rawStudent) {
    const possibleFields = ['lastName', 'last_name', 'lastname'];

    for (const field of possibleFields) {
      if (rawStudent[field] && typeof rawStudent[field] === 'string') {
        return rawStudent[field].trim();
      }
    }

    // Try to extract from full name
    if (rawStudent.fullName || rawStudent.fullname || rawStudent.name) {
      const fullName = rawStudent.fullName || rawStudent.fullname || rawStudent.name;
      const parts = fullName.trim().split(/\s+/);
      if (parts.length > 1) {
        return parts.slice(1).join(' ');
      }
    }

    return ''; // Last name is optional
  }

  normalizeExternalIds(rawStudent, platform) {
    const externalIds = { ...rawStudent.externalIds };

    // Add the specific platform external ID if not already present
    if (rawStudent.externalId && !externalIds[platform]) {
      externalIds[platform] = rawStudent.externalId;
    }

    // Add ID-based external IDs for common fields
    const idFields = {
      moodle: ['id', 'userid'],
      canvas: ['id', 'user_id'],
      generic: ['id']
    };

    const platformFields = idFields[platform] || idFields.generic;
    for (const field of platformFields) {
      if (rawStudent[field] && !externalIds[platform]) {
        externalIds[platform] = rawStudent[field].toString();
        break;
      }
    }

    return externalIds;
  }

  normalizeEnrollmentDate(rawStudent) {
    const dateFields = ['enrollmentDate', 'enrollment_date', 'created_at', 'createdAt'];

    for (const field of dateFields) {
      if (rawStudent[field]) {
        const date = new Date(rawStudent[field]);
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    // Default to current date if no enrollment date found
    return new Date();
  }

  normalizeActiveStatus(rawStudent) {
    // Multiple ways to determine if student is active
    const possibleFields = [
      'active', 'status', 'suspended', 'deleted', 'enrollmentState', 'workflow_state'
    ];

    for (const field of possibleFields) {
      const value = rawStudent[field];
      if (typeof value === 'boolean') {
        return value;
      }
      if (typeof value === 'string') {
        const lowerValue = value.toLowerCase();
        if (['active', 'enrolled', 'current', 'in_progress'].includes(lowerValue)) {
          return true;
        }
        if (['suspended', 'inactive', 'deleted', 'completed', 'concluded'].includes(lowerValue)) {
          return false;
        }
      }
      // Check for boolean indicators
      if (value === 1 || value === '1') return true;
      if (value === 0 || value === '0') return false;
    }

    // Default to active if status cannot be determined
    return true;
  }

  extractMetadata(rawStudent) {
    const metadata = { ...rawStudent.metadata };

    // Extract commonly useful metadata fields
    const metadataFields = [
      'role', 'sectionId', 'sisUserId', 'integrationId', 'login_id',
      'username', 'profileimageurl', 'time_zone', 'locale', 'last_login'
    ];

    metadataFields.forEach(field => {
      if (rawStudent[field] !== undefined) {
        metadata[field] = rawStudent[field];
      }
    });

    return metadata;
  }

  validateStudent(normalizedStudent) {
    const requiredFields = ['id', 'studentId', 'email', 'firstName'];
    const missingFields = requiredFields.filter(field => !normalizedStudent[field]);

    if (missingFields.length > 0) {
      throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedStudent.email)) {
      throw new Error('Invalid email format');
    }

    return normalizedStudent;
  }

  sanitizeForLogging(rawStudent) {
    // Remove sensitive information before logging
    const sanitized = { ...rawStudent };
    delete sanitized.email;
    delete sanitized.phone;
    delete sanitized.address;

    return sanitized;
  }

  // Merge multiple student records (useful for when same student appears in different courses)
  mergeStudents(students) {
    if (!Array.isArray(students) || students.length === 0) {
      return [];
    }

    const studentMap = new Map();

    students.forEach(student => {
      const key = student.email || student.studentId;

      if (studentMap.has(key)) {
        const existing = studentMap.get(key);

        // Merge external IDs
        existing.externalIds = {
          ...existing.externalIds,
          ...student.externalIds
        };

        // Merge metadata
        existing.metadata = {
          ...existing.metadata,
          ...student.metadata
        };

        // Keep most recent enrollment date
        if (student.enrollmentDate > existing.enrollmentDate) {
          existing.enrollmentDate = student.enrollmentDate;
        }

        // Keep active status (if any is active, mark as active)
        existing.active = existing.active || student.active;

      } else {
        studentMap.set(key, { ...student });
      }
    });

    return Array.from(studentMap.values());
  }

  // Denormalize student data for specific platform export
  denormalizeForPlatform(normalizedStudent, targetPlatform) {
    const denormalized = {
      id: normalizedStudent.externalIds[targetPlatform] || normalizedStudent.id,
      email: normalizedStudent.email,
      firstName: normalizedStudent.firstName,
      lastName: normalizedStudent.lastName
    };

    switch (targetPlatform) {
      case 'moodle':
        denormalized.firstname = normalizedStudent.firstName;
        denormalized.lastname = normalizedStudent.lastName;
        denormalized.fullname = `${normalizedStudent.firstName} ${normalizedStudent.lastName}`.trim();
        denormalized.email = normalizedStudent.email;
        denormalized.username = normalizedStudent.studentId;
        denormalized.idnumber = normalizedStudent.studentId;
        break;

      case 'canvas':
        denormalized.first_name = normalizedStudent.firstName;
        denormalized.last_name = normalizedStudent.lastName;
        denormalized.name = `${normalizedStudent.firstName} ${normalizedStudent.lastName}`.trim();
        denormalized.login_id = normalizedStudent.studentId;
        denormalized.sis_user_id = normalizedStudent.studentId;
        break;

      default:
        // Generic format
        break;
    }

    return denormalized;
  }
}

module.exports = new StudentNormalizer();