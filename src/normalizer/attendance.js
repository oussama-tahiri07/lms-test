const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');

class AttendanceNormalizer {
  normalize(rawAttendance, platform) {
    try {
      const normalized = {
        id: this.getOrCreateId(rawAttendance),
        studentId: this.normalizeStudentId(rawAttendance, platform),
        courseId: this.normalizeCourseId(rawAttendance, platform),
        attendanceDate: this.normalizeAttendanceDate(rawAttendance),
        status: this.normalizeStatus(rawAttendance),
        participationScore: this.normalizeParticipationScore(rawAttendance),
        sessionDuration: this.normalizeSessionDuration(rawAttendance),
        engagementIndicators: this.normalizeEngagementIndicators(rawAttendance),
        checkInTime: this.normalizeCheckInTime(rawAttendance),
        checkOutTime: this.normalizeCheckOutTime(rawAttendance),
        minutesLate: this.normalizeMinutesLate(rawAttendance),
        externalIds: this.normalizeExternalIds(rawAttendance, platform),
        metadata: {
          ...this.extractMetadata(rawAttendance),
          platform,
          normalizedAt: new Date().toISOString()
        }
      };

      // Add optional fields
      if (rawAttendance.absent !== undefined) {
        normalized.absent = rawAttendance.absent;
      }

      if (rawAttendance.tardy !== undefined) {
        normalized.tardy = rawAttendance.tardy;
      }

      if (rawAttendance.excused !== undefined) {
        normalized.excused = rawAttendance.excused;
      }

      if (rawAttendance.comment !== undefined) {
        normalized.comment = rawAttendance.comment;
      }

      if (rawAttendance.instructorId !== undefined) {
        normalized.instructorId = rawAttendance.instructorId;
      }

      return this.validateAttendance(normalized);

    } catch (error) {
      logger.logSync('warn', `Failed to normalize attendance: ${error.message}`, {
        platform,
        rawAttendance: this.sanitizeForLogging(rawAttendance)
      });
      throw new Error(`Attendance normalization failed: ${error.message}`);
    }
  }

  getOrCreateId(rawAttendance) {
    return rawAttendance.id || uuidv4();
  }

  normalizeStudentId(rawAttendance, platform) {
    const possibleFields = ['studentId', 'student_id', 'userid', 'user_id'];

    for (const field of possibleFields) {
      if (rawAttendance[field]) {
        return rawAttendance[field].toString();
      }
    }

    // For some platforms, student ID might be in nested objects
    if (rawAttendance.user?.id) {
      return rawAttendance.user.id.toString();
    }

    // Student ID might be optional for attendance records (session-level records)
    return null;
  }

  normalizeCourseId(rawAttendance, platform) {
    const possibleFields = ['courseId', 'course_id', 'courseid'];

    for (const field of possibleFields) {
      if (rawAttendance[field]) {
        return rawAttendance[field].toString();
      }
    }

    // For some platforms, course ID might be in context
    if (rawAttendance.context_id) {
      return rawAttendance.context_id.toString();
    }

    throw new Error('Course ID is required for attendance record');
  }

  normalizeAttendanceDate(rawAttendance) {
    const dateFields = [
      'attendanceDate', 'attendance_date', 'date', 'sessdate', 'session_date'
    ];

    for (const field of dateFields) {
      if (rawAttendance[field]) {
        const date = new Date(
          field.includes('sessdate') ? rawAttendance[field] * 1000 : rawAttendance[field]
        );
        if (!isNaN(date.getTime())) {
          // Return just the date part (no time)
          return new Date(date.getFullYear(), date.getMonth(), date.getDate());
        }
      }
    }

    // Try to extract from datetime fields
    const datetimeFields = ['checkInTime', 'check_in_time', 'start_time', 'startTime'];
    for (const field of datetimeFields) {
      if (rawAttendance[field]) {
        const date = new Date(rawAttendance[field]);
        if (!isNaN(date.getTime())) {
          return new Date(date.getFullYear(), date.getMonth(), date.getDate());
        }
      }
    }

    throw new Error('Valid attendance date is required');
  }

  normalizeStatus(rawAttendance) {
    const possibleFields = ['status', 'attendance_status', 'state', 'presence'];

    for (const field of possibleFields) {
      if (rawAttendance[field] && typeof rawAttendance[field] === 'string') {
        const status = rawAttendance[field].toLowerCase();

        // Normalize common attendance status values
        if (['present', 'attended', 'here', 'on_time'].includes(status)) {
          return 'present';
        }
        if (['absent', 'not_present', 'away', 'missing'].includes(status)) {
          return 'absent';
        }
        if (['late', 'tardy', 'delayed'].includes(status)) {
          return 'late';
        }
        if (['excused', 'excused_absence', 'authorized_absence'].includes(status)) {
          return 'excused';
        }
        if (['partial', 'partial_attendance', 'left_early'].includes(status)) {
          return 'partial';
        }

        return status;
      }
    }

    // Determine status from boolean fields
    if (rawAttendance.present === true) return 'present';
    if (rawAttendance.absent === true) return 'absent';
    if (rawAttendance.tardy === true) return 'late';
    if (rawAttendance.excused === true) return 'excused';

    // Default to present if no clear status is found
    return 'present';
  }

  normalizeParticipationScore(rawAttendance) {
    if (rawAttendance.participationScore !== undefined && rawAttendance.participationScore !== null) {
      const score = parseFloat(rawAttendance.participationScore);
      if (!isNaN(score)) {
        return Math.max(0, Math.min(100, score)); // Clamp between 0 and 100
      }
    }

    // Look for participation in engagement indicators
    if (rawAttendance.engagementIndicators?.participation) {
      const participation = parseFloat(rawAttendance.engagementIndicators.participation);
      if (!isNaN(participation)) {
        return Math.max(0, Math.min(100, participation));
      }
    }

    return null; // Participation score is optional
  }

  normalizeSessionDuration(rawAttendance) {
    if (rawAttendance.sessionDuration !== undefined && rawAttendance.sessionDuration !== null) {
      const duration = parseInt(rawAttendance.sessionDuration);
      if (!isNaN(duration) && duration >= 0) {
        return duration;
      }
    }

    // Try to calculate from other fields
    if (rawAttendance.duration !== undefined) {
      const duration = parseInt(rawAttendance.duration);
      if (!isNaN(duration) && duration >= 0) {
        return duration;
      }
    }

    // Calculate from check-in and check-out times
    const checkIn = this.normalizeCheckInTime(rawAttendance);
    const checkOut = this.normalizeCheckOutTime(rawAttendance);

    if (checkIn && checkOut && checkOut > checkIn) {
      return Math.round((checkOut.getTime() - checkIn.getTime()) / (1000 * 60)); // Convert to minutes
    }

    return null; // Session duration is optional
  }

  normalizeEngagementIndicators(rawAttendance) {
    if (rawAttendance.engagementIndicators && typeof rawAttendance.engagementIndicators === 'object') {
      return rawAttendance.engagementIndicators;
    }

    // Build engagement indicators from individual fields
    const indicators = {};

    const engagementFields = [
      'participation', 'interaction', 'attention', 'comprehension',
      'questions_asked', 'responses_given', 'chat_messages', 'poll_responses'
    ];

    engagementFields.forEach(field => {
      if (rawAttendance[field] !== undefined) {
        indicators[field] = rawAttendance[field];
      }
    });

    return Object.keys(indicators).length > 0 ? indicators : {};
  }

  normalizeCheckInTime(rawAttendance) {
    const timeFields = [
      'checkInTime', 'check_in_time', 'start_time', 'startTime', 'login_time'
    ];

    for (const field of timeFields) {
      if (rawAttendance[field]) {
        const date = new Date(rawAttendance[field]);
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Check-in time is optional
  }

  normalizeCheckOutTime(rawAttendance) {
    const timeFields = [
      'checkOutTime', 'check_out_time', 'end_time', 'endTime', 'logout_time'
    ];

    for (const field of timeFields) {
      if (rawAttendance[field]) {
        const date = new Date(rawAttendance[field]);
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Check-out time is optional
  }

  normalizeMinutesLate(rawAttendance) {
    if (rawAttendance.minutesLate !== undefined && rawAttendance.minutesLate !== null) {
      const minutesLate = parseInt(rawAttendance.minutesLate);
      if (!isNaN(minutesLate) && minutesLate >= 0) {
        return minutesLate;
      }
    }

    // Calculate from tardy fields
    if (rawAttendance.tardy || rawAttendance.late) {
      // Try to calculate actual minutes late from timestamps
      const checkIn = this.normalizeCheckInTime(rawAttendance);
      const attendanceDate = this.normalizeAttendanceDate(rawAttendance);

      if (checkIn && attendanceDate) {
        // Assume class starts at the beginning of the attendance date
        const classStart = new Date(attendanceDate);
        const minutesLate = Math.round((checkIn.getTime() - classStart.getTime()) / (1000 * 60));

        return Math.max(0, minutesLate);
      }

      return 5; // Default to 5 minutes late if tardy but no specific time
    }

    return null; // Minutes late is optional
  }

  normalizeExternalIds(rawAttendance, platform) {
    const externalIds = { ...rawAttendance.externalIds };

    // Add the specific platform external ID if not already present
    if (rawAttendance.externalId && !externalIds[platform]) {
      externalIds[platform] = rawAttendance.externalId;
    }

    // Add ID-based external IDs for common fields
    const idFields = {
      moodle: ['id', 'sessionid'],
      canvas: ['id', 'attendance_event_id'],
      generic: ['id']
    };

    const platformFields = idFields[platform] || idFields.generic;
    for (const field of platformFields) {
      if (rawAttendance[field] && !externalIds[platform]) {
        externalIds[platform] = rawAttendance[field].toString();
        break;
      }
    }

    return externalIds;
  }

  extractMetadata(rawAttendance) {
    const metadata = { ...rawAttendance.metadata };

    // Extract commonly useful metadata fields
    const metadataFields = [
      'description', 'session_name', 'location', 'room',
      'session_type', 'modality', 'instructor_notes', 'auto_recorded',
      'source', 'import_id', 'last_modified', 'created_by'
    ];

    metadataFields.forEach(field => {
      if (rawAttendance[field] !== undefined) {
        metadata[field] = rawAttendance[field];
      }
    });

    return metadata;
  }

  validateAttendance(normalizedAttendance) {
    const requiredFields = ['id', 'courseId', 'attendanceDate', 'status'];
    const missingFields = requiredFields.filter(field => normalizedAttendance[field] === undefined);

    if (missingFields.length > 0) {
      throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }

    // Validate status
    const validStatuses = ['present', 'absent', 'late', 'excused', 'partial'];
    if (!validStatuses.includes(normalizedAttendance.status)) {
      logger.logSync('warn', `Invalid attendance status: ${normalizedAttendance.status}`, {
        attendanceId: normalizedAttendance.id
      });
    }

    // Validate participation score
    if (normalizedAttendance.participationScore !== null) {
      if (typeof normalizedAttendance.participationScore !== 'number' ||
          normalizedAttendance.participationScore < 0 ||
          normalizedAttendance.participationScore > 100) {
        throw new Error('Participation score must be between 0 and 100');
      }
    }

    // Validate session duration
    if (normalizedAttendance.sessionDuration !== null) {
      if (typeof normalizedAttendance.sessionDuration !== 'number' ||
          normalizedAttendance.sessionDuration < 0) {
        throw new Error('Session duration must be a positive number');
      }
    }

    // Validate minutes late
    if (normalizedAttendance.minutesLate !== null) {
      if (typeof normalizedAttendance.minutesLate !== 'number' ||
          normalizedAttendance.minutesLate < 0) {
        throw new Error('Minutes late must be a non-negative number');
      }
    }

    // Validate date logic
    if (normalizedAttendance.checkInTime && normalizedAttendance.checkOutTime) {
      if (normalizedAttendance.checkOutTime <= normalizedAttendance.checkInTime) {
        throw new Error('Check-out time must be after check-in time');
      }
    }

    return normalizedAttendance;
  }

  sanitizeForLogging(rawAttendance) {
    // Remove potentially sensitive information before logging
    const sanitized = { ...rawAttendance };
    delete sanitized.comment;
    delete sanitized.instructor_notes;

    return sanitized;
  }

  // Calculate attendance statistics
  calculateAttendanceStats(attendanceRecords) {
    if (!Array.isArray(attendanceRecords) || attendanceRecords.length === 0) {
      return {
        total: 0,
        present: 0,
        absent: 0,
        late: 0,
        excused: 0,
        partial: 0,
        attendanceRate: 0,
        averageParticipationScore: 0,
        averageSessionDuration: 0
      };
    }

    const stats = {
      total: attendanceRecords.length,
      present: 0,
      absent: 0,
      late: 0,
      excused: 0,
      partial: 0,
      withParticipationScore: 0,
      totalParticipationScore: 0,
      withSessionDuration: 0,
      totalSessionDuration: 0
    };

    attendanceRecords.forEach(record => {
      switch (record.status) {
        case 'present':
          stats.present++;
          break;
        case 'absent':
          stats.absent++;
          break;
        case 'late':
          stats.late++;
          break;
        case 'excused':
          stats.excused++;
          break;
        case 'partial':
          stats.partial++;
          break;
      }

      if (record.participationScore !== null && typeof record.participationScore === 'number') {
        stats.withParticipationScore++;
        stats.totalParticipationScore += record.participationScore;
      }

      if (record.sessionDuration !== null && typeof record.sessionDuration === 'number') {
        stats.withSessionDuration++;
        stats.totalSessionDuration += record.sessionDuration;
      }
    });

    const presentEquivalent = stats.present + stats.late + stats.partial;

    return {
      total: stats.total,
      present: stats.present,
      absent: stats.absent,
      late: stats.late,
      excused: stats.excused,
      partial: stats.partial,
      attendanceRate: Math.round((presentEquivalent / stats.total) * 100 * 100) / 100,
      averageParticipationScore: stats.withParticipationScore > 0
        ? Math.round((stats.totalParticipationScore / stats.withParticipationScore) * 100) / 100
        : 0,
      averageSessionDuration: stats.withSessionDuration > 0
        ? Math.round(stats.totalSessionDuration / stats.withSessionDuration)
        : 0
    };
  }

  // Group attendance records by date
  groupByDate(attendanceRecords) {
    const grouped = {};

    attendanceRecords.forEach(record => {
      const dateKey = record.attendanceDate.toISOString().split('T')[0];

      if (!grouped[dateKey]) {
        grouped[dateKey] = {
          date: record.attendanceDate,
          records: [],
          stats: null
        };
      }

      grouped[dateKey].records.push(record);
    });

    // Calculate stats for each date
    Object.keys(grouped).forEach(dateKey => {
      grouped[dateKey].stats = this.calculateAttendanceStats(grouped[dateKey].records);
    });

    return grouped;
  }
}

module.exports = new AttendanceNormalizer();