const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');

class SubmissionNormalizer {
  normalize(rawSubmission, platform) {
    try {
      const normalized = {
        id: this.getOrCreateId(rawSubmission),
        studentId: this.normalizeStudentId(rawSubmission, platform),
        courseId: this.normalizeCourseId(rawSubmission, platform),
        assignmentId: this.normalizeAssignmentId(rawSubmission, platform),
        assignmentName: this.normalizeAssignmentName(rawSubmission),
        submittedAt: this.normalizeSubmittedAt(rawSubmission),
        modifiedAt: this.normalizeModifiedAt(rawSubmission),
        status: this.normalizeStatus(rawSubmission),
        score: this.normalizeScore(rawSubmission),
        textContent: this.normalizeTextContent(rawSubmission),
        fileAttachments: this.normalizeFileAttachments(rawSubmission),
        submissionStatus: this.normalizeSubmissionStatus(rawSubmission),
        plagiarismScore: this.normalizePlagiarismScore(rawSubmission),
        externalIds: this.normalizeExternalIds(rawSubmission, platform),
        metadata: {
          ...this.extractMetadata(rawSubmission),
          platform,
          normalizedAt: new Date().toISOString()
        }
      };

      // Add optional fields
      if (rawSubmission.late !== undefined) {
        normalized.late = rawSubmission.late;
      }

      if (rawSubmission.missing !== undefined) {
        normalized.missing = rawSubmission.missing;
      }

      if (rawSubmission.excused !== undefined) {
        normalized.excused = rawSubmission.excused;
      }

      if (rawSubmission.attempt !== undefined) {
        normalized.attempt = rawSubmission.attempt;
      }

      if (rawSubmission.workflowState !== undefined) {
        normalized.workflowState = rawSubmission.workflowState;
      }

      return this.validateSubmission(normalized);

    } catch (error) {
      logger.logSync('warn', `Failed to normalize submission: ${error.message}`, {
        platform,
        rawSubmission: this.sanitizeForLogging(rawSubmission)
      });
      throw new Error(`Submission normalization failed: ${error.message}`);
    }
  }

  getOrCreateId(rawSubmission) {
    return rawSubmission.id || uuidv4();
  }

  normalizeStudentId(rawSubmission, platform) {
    const possibleFields = ['studentId', 'student_id', 'userid', 'user_id'];

    for (const field of possibleFields) {
      if (rawSubmission[field]) {
        return rawSubmission[field].toString();
      }
    }

    throw new Error('Student ID is required for submission');
  }

  normalizeCourseId(rawSubmission, platform) {
    const possibleFields = ['courseId', 'course_id', 'courseid'];

    for (const field of possibleFields) {
      if (rawSubmission[field]) {
        return rawSubmission[field].toString();
      }
    }

    throw new Error('Course ID is required for submission');
  }

  normalizeAssignmentId(rawSubmission, platform) {
    const possibleFields = [
      'assignmentId', 'assignment_id', 'assignmentid', 'assignment'
    ];

    for (const field of possibleFields) {
      if (rawSubmission[field]) {
        return rawSubmission[field].toString();
      }
    }

    throw new Error('Assignment ID is required for submission');
  }

  normalizeAssignmentName(rawSubmission) {
    // Try to get from assignment data
    if (rawSubmission.assignment?.name) {
      return rawSubmission.assignment.name;
    }

    if (rawSubmission.assignmentName) {
      return rawSubmission.assignmentName;
    }

    // Create default name from assignment ID
    if (rawSubmission.assignmentId || rawSubmission.assignment_id) {
      const id = rawSubmission.assignmentId || rawSubmission.assignment_id;
      return `Assignment ${id}`;
    }

    return 'Unknown Assignment';
  }

  normalizeSubmittedAt(rawSubmission) {
    const dateFields = [
      'submittedAt', 'submitted_at', 'timecreated', 'created_at',
      'created', 'submission_date'
    ];

    for (const field of dateFields) {
      if (rawSubmission[field]) {
        const date = new Date(
          field.includes('timecreated') ? rawSubmission[field] * 1000 : rawSubmission[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Submitted date is optional
  }

  normalizeModifiedAt(rawSubmission) {
    const dateFields = [
      'modifiedAt', 'modified_at', 'timemodified', 'last_modified',
      'updated_at', 'updatedAt'
    ];

    for (const field of dateFields) {
      if (rawSubmission[field]) {
        const date = new Date(
          field.includes('timemodified') ? rawSubmission[field] * 1000 : rawSubmission[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    // Fall back to submitted date if available
    return this.normalizeSubmittedAt(rawSubmission);
  }

  normalizeStatus(rawSubmission) {
    const possibleFields = ['status', 'workflow_state', 'state', 'submission_status'];

    for (const field of possibleFields) {
      if (rawSubmission[field] && typeof rawSubmission[field] === 'string') {
        const status = rawSubmission[field].toLowerCase();

        // Normalize common status values
        if (['submitted', 'complete', 'done', 'finished'].includes(status)) {
          return 'submitted';
        }
        if (['draft', 'in_progress', 'started'].includes(status)) {
          return 'draft';
        }
        if (['late', 'overdue'].includes(status)) {
          return 'late';
        }
        if (['missing', 'not_submitted', 'unsubmitted'].includes(status)) {
          return 'missing';
        }

        return status;
      }
    }

    // Determine status from other fields
    if (rawSubmission.submittedAt || rawSubmission.timecreated) {
      return 'submitted';
    }
    if (rawSubmission.missing || !rawSubmission.submittedAt) {
      return 'missing';
    }

    return 'unknown';
  }

  normalizeScore(rawSubmission) {
    if (rawSubmission.score !== undefined && rawSubmission.score !== null) {
      const score = parseFloat(rawSubmission.score);
      if (!isNaN(score)) {
        return score;
      }
    }

    if (rawSubmission.grade !== undefined && rawSubmission.grade !== null) {
      const grade = parseFloat(rawSubmission.grade);
      if (!isNaN(grade)) {
        return grade;
      }
    }

    return null; // Score is optional
  }

  normalizeTextContent(rawSubmission) {
    const possibleFields = ['textContent', 'body', 'onlinetext', 'text', 'content'];

    for (const field of possibleFields) {
      if (rawSubmission[field] && typeof rawSubmission[field] === 'string') {
        return rawSubmission[field].trim();
      }
    }

    return null; // Text content is optional
  }

  normalizeFileAttachments(rawSubmission) {
    const attachments = [];

    // Try different field names for file attachments
    const fileFields = [
      'files', 'attachments', 'file_attachments', 'fileAttachments',
      'submittedfiles', 'submission_files'
    ];

    for (const field of fileFields) {
      if (rawSubmission[field] && Array.isArray(rawSubmission[field])) {
        attachments.push(...rawSubmission[field]);
      }
    }

    // Normalize file objects
    return attachments
      .filter(file => file && (file.filename || file.name || file.filepath))
      .map(file => ({
        id: file.id?.toString() || null,
        filename: file.filename || file.name || file.filepath,
        filepath: file.filepath || file.path,
        filesize: file.filesize || file.size || 0,
        mimetype: file.mimetype || file.type || 'application/octet-stream',
        url: file.url || file.fileurl || null,
        createdAt: file.created_at || file.timecreated
          ? new Date(
              file.created_at ? file.created_at : file.timecreated * 1000
            )
          : null
      }));
  }

  normalizeSubmissionStatus(rawSubmission) {
    const possibleFields = [
      'submissionStatus', 'submission_status', 'submissionstate',
      'grade_status', 'grading_status'
    ];

    for (const field of possibleFields) {
      if (rawSubmission[field] && typeof rawSubmission[field] === 'string') {
        return rawSubmission[field].toLowerCase();
      }
    }

    return this.normalizeStatus(rawSubmission);
  }

  normalizePlagiarismScore(rawSubmission) {
    if (rawSubmission.plagiarismScore !== undefined && rawSubmission.plagiarismScore !== null) {
      const score = parseFloat(rawSubmission.plagiarismScore);
      if (!isNaN(score)) {
        return Math.round(score * 100) / 100; // Round to 2 decimals
      }
    }

    // Look for plagiarism data in plugins or metadata
    if (rawSubmission.plugins) {
      const plagiarismPlugin = rawSubmission.plugins.find(
        plugin => plugin.type === 'plagiarism' || plugin.name === 'plagiarism'
      );
      if (plagiarismPlugin && plagiarismPlugin.externaldata?.score) {
        return parseFloat(plagiarismPlugin.externaldata.score);
      }
    }

    if (rawSubmission.metadata?.plagiarismScore !== undefined) {
      return parseFloat(rawSubmission.metadata.plagiarismScore);
    }

    return null; // Plagiarism score is optional
  }

  normalizeExternalIds(rawSubmission, platform) {
    const externalIds = { ...rawSubmission.externalIds };

    // Add the specific platform external ID if not already present
    if (rawSubmission.externalId && !externalIds[platform]) {
      externalIds[platform] = rawSubmission.externalId;
    }

    // Add ID-based external IDs for common fields
    const idFields = {
      moodle: ['id'],
      canvas: ['id'],
      generic: ['id']
    };

    const platformFields = idFields[platform] || idFields.generic;
    for (const field of platformFields) {
      if (rawSubmission[field] && !externalIds[platform]) {
        externalIds[platform] = rawSubmission[field].toString();
        break;
      }
    }

    return externalIds;
  }

  extractMetadata(rawSubmission) {
    const metadata = { ...rawSubmission.metadata };

    // Extract commonly useful metadata fields
    const metadataFields = [
      'attempt', 'workflow_state', 'grade_matches_current_submission',
      'graded_at', 'grader_id', 'posted_at', 'preview_url', 'url',
      'submission_type', 'group_id', 'discussion_entries',
      'late_policy_status', 'points_deducted', 'seconds_late'
    ];

    metadataFields.forEach(field => {
      if (rawSubmission[field] !== undefined) {
        metadata[field] = rawSubmission[field];
      }
    });

    return metadata;
  }

  validateSubmission(normalizedSubmission) {
    const requiredFields = ['id', 'studentId', 'courseId', 'assignmentId'];
    const missingFields = requiredFields.filter(field => normalizedSubmission[field] === undefined);

    if (missingFields.length > 0) {
      throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }

    // Validate date logic
    if (normalizedSubmission.submittedAt && normalizedSubmission.modifiedAt) {
      if (normalizedSubmission.modifiedAt < normalizedSubmission.submittedAt) {
        logger.logSync('warn', 'Modified date is before submitted date', {
          submissionId: normalizedSubmission.id
        });
      }
    }

    // Validate file attachments
    if (normalizedSubmission.fileAttachments) {
      normalizedSubmission.fileAttachments.forEach(file => {
        if (file.filesize && file.filesize < 0) {
          throw new Error('File size cannot be negative');
        }
      });
    }

    // Validate plagiarism score
    if (normalizedSubmission.plagiarismScore !== null) {
      if (typeof normalizedSubmission.plagiarismScore !== 'number' ||
          normalizedSubmission.plagiarismScore < 0 ||
          normalizedSubmission.plagiarismScore > 100) {
        logger.logSync('warn', 'Invalid plagiarism score', {
          submissionId: normalizedSubmission.id,
          plagiarismScore: normalizedSubmission.plagiarismScore
        });
      }
    }

    return normalizedSubmission;
  }

  sanitizeForLogging(rawSubmission) {
    // Remove sensitive information before logging
    const sanitized = { ...rawSubmission };
    delete sanitized.textContent;
    delete sanitized.files;
    delete sanitized.attachments;

    return sanitized;
  }

  // Calculate submission statistics
  calculateSubmissionStats(submissions) {
    if (!Array.isArray(submissions) || submissions.length === 0) {
      return {
        total: 0,
        submitted: 0,
        draft: 0,
        late: 0,
        missing: 0,
        submissionRate: 0,
        averageScore: 0,
        averagePlagiarismScore: null
      };
    }

    const stats = {
      total: submissions.length,
      submitted: 0,
      draft: 0,
      late: 0,
      missing: 0,
      withScore: 0,
      withPlagiarismScore: 0,
      totalScore: 0,
      totalPlagiarismScore: 0
    };

    submissions.forEach(submission => {
      switch (submission.status) {
        case 'submitted':
          stats.submitted++;
          break;
        case 'draft':
          stats.draft++;
          break;
        case 'late':
          stats.late++;
          break;
        case 'missing':
          stats.missing++;
          break;
      }

      if (submission.score !== null && typeof submission.score === 'number') {
        stats.withScore++;
        stats.totalScore += submission.score;
      }

      if (submission.plagiarismScore !== null && typeof submission.plagiarismScore === 'number') {
        stats.withPlagiarismScore++;
        stats.totalPlagiarismScore += submission.plagiarismScore;
      }
    });

    return {
      total: stats.total,
      submitted: stats.submitted,
      draft: stats.draft,
      late: stats.late,
      missing: stats.missing,
      submissionRate: Math.round((stats.submitted / stats.total) * 100 * 100) / 100,
      averageScore: stats.withScore > 0
        ? Math.round((stats.totalScore / stats.withScore) * 100) / 100
        : 0,
      averagePlagiarismScore: stats.withPlagiarismScore > 0
        ? Math.round((stats.totalPlagiarismScore / stats.withPlagiarismScore) * 100) / 100
        : null
    };
  }
}

module.exports = new SubmissionNormalizer();