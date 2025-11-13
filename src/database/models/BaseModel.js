const db = require('../connection');
const logger = require('../../utils/logger');

class BaseModel {
  constructor(tableName) {
    this.tableName = tableName;
  }

  async findById(id, columns = '*') {
    try {
      const query = `SELECT ${columns} FROM ${this.tableName} WHERE id = $1`;
      const result = await db.query(query, [id]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findById', table: this.tableName, id });
      throw error;
    }
  }

  async findOne(conditions = {}, columns = '*') {
    try {
      const { whereClause, params } = this.buildWhereClause(conditions);
      const query = `SELECT ${columns} FROM ${this.tableName} ${whereClause} LIMIT 1`;
      const result = await db.query(query, params);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findOne', table: this.tableName, conditions });
      throw error;
    }
  }

  async findMany(conditions = {}, options = {}) {
    try {
      const {
        columns = '*',
        orderBy = 'created_at DESC',
        limit = 50,
        offset = 0
      } = options;

      const { whereClause, params } = this.buildWhereClause(conditions);
      const query = `
        SELECT ${columns}
        FROM ${this.tableName}
        ${whereClause}
        ORDER BY ${orderBy}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const result = await db.query(query, [...params, limit, offset]);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'findMany', table: this.tableName, conditions, options });
      throw error;
    }
  }

  async create(data) {
    try {
      const columns = Object.keys(data);
      const values = Object.values(data);
      const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');

      const query = `
        INSERT INTO ${this.tableName} (${columns.join(', ')})
        VALUES (${placeholders})
        RETURNING *
      `;

      const result = await db.query(query, values);
      return result.rows[0];
    } catch (error) {
      logger.logError(error, { operation: 'create', table: this.tableName, data });
      throw error;
    }
  }

  async update(id, data) {
    try {
      const columns = Object.keys(data);
      const values = Object.values(data);
      const setClause = columns.map((col, index) => `${col} = $${index + 2}`).join(', ');

      const query = `
        UPDATE ${this.tableName}
        SET ${setClause}, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *
      `;

      const result = await db.query(query, [id, ...values]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'update', table: this.tableName, id, data });
      throw error;
    }
  }

  async updateByConditions(conditions, data) {
    try {
      const { whereClause, params } = this.buildWhereClause(conditions);
      const columns = Object.keys(data);
      const values = Object.values(data);
      const setClause = columns.map((col, index) => `${col} = $${params.length + index + 1}`).join(', ');

      const query = `
        UPDATE ${this.tableName}
        SET ${setClause}, updated_at = CURRENT_TIMESTAMP
        ${whereClause}
        RETURNING *
      `;

      const result = await db.query(query, [...values, ...params]);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'updateByConditions', table: this.tableName, conditions, data });
      throw error;
    }
  }

  async delete(id) {
    try {
      const query = `DELETE FROM ${this.tableName} WHERE id = $1 RETURNING *`;
      const result = await db.query(query, [id]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'delete', table: this.tableName, id });
      throw error;
    }
  }

  async deleteByConditions(conditions) {
    try {
      const { whereClause, params } = this.buildWhereClause(conditions);
      const query = `DELETE FROM ${this.tableName} ${whereClause} RETURNING *`;
      const result = await db.query(query, params);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'deleteByConditions', table: this.tableName, conditions });
      throw error;
    }
  }

  async count(conditions = {}) {
    try {
      const { whereClause, params } = this.buildWhereClause(conditions);
      const query = `SELECT COUNT(*) as count FROM ${this.tableName} ${whereClause}`;
      const result = await db.query(query, params);
      return parseInt(result.rows[0].count);
    } catch (error) {
      logger.logError(error, { operation: 'count', table: this.tableName, conditions });
      throw error;
    }
  }

  async exists(conditions) {
    try {
      const count = await this.count(conditions);
      return count > 0;
    } catch (error) {
      logger.logError(error, { operation: 'exists', table: this.tableName, conditions });
      throw error;
    }
  }

  async findWithPagination(conditions = {}, options = {}) {
    try {
      const {
        columns = '*',
        orderBy = 'created_at DESC',
        page = 1,
        limit = 50
      } = options;

      const offset = (page - 1) * limit;

      // Get total count
      const total = await this.count(conditions);

      // Get data
      const data = await this.findMany(conditions, {
        columns,
        orderBy,
        limit,
        offset
      });

      return {
        data,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'findWithPagination', table: this.tableName, conditions, options });
      throw error;
    }
  }

  async bulkCreate(records) {
    try {
      if (!records || records.length === 0) {
        return [];
      }

      const columns = Object.keys(records[0]);
      const values = records.map(record => Object.values(record));
      const placeholders = values.map((_, rowIndex) =>
        `(${columns.map((_, colIndex) => `$${rowIndex * columns.length + colIndex + 1}`).join(', ')})`
      ).join(', ');

      const flatValues = values.flat();

      const query = `
        INSERT INTO ${this.tableName} (${columns.join(', ')})
        VALUES ${placeholders}
        RETURNING *
      `;

      const result = await db.query(query, flatValues);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'bulkCreate', table: this.tableName, recordCount: records?.length });
      throw error;
    }
  }

  async bulkUpdate(updates) {
    try {
      if (!updates || updates.length === 0) {
        return [];
      }

      const results = [];
      for (const update of updates) {
        const { id, ...data } = update;
        const result = await this.update(id, data);
        if (result) {
          results.push(result);
        }
      }

      return results;
    } catch (error) {
      logger.logError(error, { operation: 'bulkUpdate', table: this.tableName, updateCount: updates?.length });
      throw error;
    }
  }

  buildWhereClause(conditions) {
    const clauses = [];
    const params = [];
    let paramIndex = 1;

    Object.entries(conditions).forEach(([key, value]) => {
      if (value === null || value === undefined) {
        clauses.push(`${key} IS NULL`);
      } else if (Array.isArray(value)) {
        if (value.length > 0) {
          const placeholders = value.map(() => `$${paramIndex++}`).join(', ');
          clauses.push(`${key} IN (${placeholders})`);
          params.push(...value);
        }
      } else if (typeof value === 'object' && value.operator) {
        // Support for custom operators like { operator: '>', value: 100 }
        clauses.push(`${key} ${value.operator} $${paramIndex++}`);
        params.push(value.value);
      } else {
        clauses.push(`${key} = $${paramIndex++}`);
        params.push(value);
      }
    });

      return {
        whereClause: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
        params
      };
    }

    async search(searchTerm, searchFields = [], conditions = {}, options = {}) {
      try {
        if (!searchTerm || searchFields.length === 0) {
          return this.findWithPagination(conditions, options);
        }

        const { columns = '*', orderBy, page = 1, limit = 50 } = options;
        const offset = (page - 1) * limit;

        // Build search conditions
        const searchConditions = searchFields.map(field => `${field} ILIKE $1`).join(' OR ');
        const searchParams = [`%${searchTerm}%`];

        // Combine with other conditions
        const { whereClause, params } = this.buildWhereClause(conditions);
        const finalWhereClause = whereClause
          ? `WHERE (${searchConditions}) AND ${whereClause.substring(6)}` // Remove "WHERE " from whereClause
          : `WHERE ${searchConditions}`;

        // Get total count
        const countQuery = `SELECT COUNT(*) as count FROM ${this.tableName} ${finalWhereClause}`;
        const countResult = await db.query(countQuery, [...searchParams, ...params]);
        const total = parseInt(countResult.rows[0].count);

        // Get data
        const dataQuery = `
          SELECT ${columns}
          FROM ${this.tableName}
          ${finalWhereClause}
          ORDER BY ${orderBy || 'created_at DESC'}
          LIMIT $${searchParams.length + params.length + 1} OFFSET $${searchParams.length + params.length + 2}
        `;

        const dataResult = await db.query(dataQuery, [...searchParams, ...params, limit, offset]);

        return {
          data: dataResult.rows,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            hasNext: page * limit < total,
            hasPrev: page > 1
          }
        };
      } catch (error) {
        logger.logError(error, { operation: 'search', table: this.tableName, searchTerm, searchFields });
        throw error;
      }
    }

    async transaction(callback) {
      return await db.transaction(callback);
    }

    parseJsonField(data, fieldName) {
      if (data[fieldName] && typeof data[fieldName] === 'string') {
        try {
          data[fieldName] = JSON.parse(data[fieldName]);
        } catch (error) {
          logger.warn(`Failed to parse JSON field ${fieldName}`, {
            table: this.tableName,
            fieldValue: data[fieldName],
            error: error.message
          });
        }
      }
      return data;
    }

    stringifyJsonField(data, fieldName) {
      if (data[fieldName] && typeof data[fieldName] === 'object') {
        data[fieldName] = JSON.stringify(data[fieldName]);
      }
      return data;
    }
  }

  module.exports = BaseModel;