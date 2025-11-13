# LMS Connector - Educational Data Synchronization Microservice

A Node.js microservice that synchronizes educational data (grades, submissions, attendance) from Moodle and Canvas using OAuth2, stores it in PostgreSQL, and provides REST API access for educational analytics.

## Overview

This microservice extracts learning traces from educational platforms and normalizes them into a common format that can be used for analytics, reporting, and student success initiatives.

## Features

### Platform Integration
- **Moodle Integration**: OAuth2 authentication with full data extraction
- **Canvas Integration**: OAuth2 authentication with comprehensive API access
- **Extensible Architecture**: Easy to add new LMS platform adapters

### Data Types Synchronized
- **Student Profiles**: Enrollment data and demographic information
- **Course Information**: Course catalog, schedules, and instructor data
- **Grades**: Assessment scores, rubrics, and grading history
- **Submissions**: Assignment submissions, files, and plagiarism scores
- **Attendance**: Class participation, engagement metrics, and attendance records

### Core Capabilities
- **Incremental Sync**: Only sync changes since last synchronization
- **Data Normalization**: Common data model across different LMS platforms
- **Retry Logic**: Automatic retry with exponential backoff for failed operations
- **Audit Logging**: Complete audit trail of all sync operations
- **Health Monitoring**: Comprehensive health checks and monitoring endpoints

## Quick Start

### Prerequisites
- Node.js 18+
- PostgreSQL 12+
- Moodle or Canvas instance with OAuth2 access

### Installation

1. **Clone and install dependencies**
```bash
git clone <repository-url>
cd lms-connector
npm install
```

2. **Configure environment variables**
```bash
cp .env.example .env
# Edit .env with your database and OAuth credentials
```

3. **Set up database**
```bash
# Create PostgreSQL database
createdb lms_connector

# Run database migrations
npm run migrate
```

4. **Start the service**
```bash
# Development
npm run dev

# Production
npm start
```

## Configuration

### Environment Variables

Key environment variables in `.env`:

```bash
# Server
NODE_ENV=development
PORT=3000

# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=lms_connector
DB_USER=postgres
DB_PASSWORD=your_password

# Moodle OAuth
MOODLE_CLIENT_ID=your_moodle_client_id
MOODLE_CLIENT_SECRET=your_moodle_client_secret
MOODLE_BASE_URL=https://your-moodle-instance.com

# Canvas OAuth
CANVAS_CLIENT_ID=your_canvas_client_id
CANVAS_CLIENT_SECRET=your_canvas_client_secret
CANVAS_BASE_URL=https://your-canvas-instance.com

# Security
JWT_SECRET=your_jwt_secret_here
ENCRYPTION_KEY=your_32_character_encryption_key
```

### OAuth2 Setup

#### Moodle
1. Create OAuth2 service in Moodle: `Site administration > Server > OAuth 2 services`
2. Create new service with callback URL: `http://localhost:3000/api/auth/oauth/moodle/callback`
3. Note client ID and secret for environment variables

#### Canvas
1. Create developer key in Canvas: `Account > Developer Keys`
2. Set redirect URI: `http://localhost:3000/api/auth/oauth/canvas/callback`
3. Configure required scopes for courses, users, assignments, and submissions

## API Documentation

### Health Endpoints
- `GET /health` - Basic health check
- `GET /health/detailed` - Comprehensive health status
- `GET /health/ready` - Readiness probe
- `GET /health/live` - Liveness probe

### Authentication
- `POST /api/auth/oauth/moodle/authorize` - Initiate Moodle OAuth
- `POST /api/auth/oauth/canvas/authorize` - Initiate Canvas OAuth
- `POST /api/auth/refresh` - Refresh access token
- `POST /api/auth/revoke` - Revoke access token

### Sync Management
- `POST /api/sync/trigger` - Trigger manual synchronization
- `GET /api/sync/status` - Get current sync status
- `GET /api/sync/logs` - View synchronization logs
- `GET /api/sync/statistics` - Sync performance statistics

### Data Access
- `GET /api/students` - Query student data with filtering
- `GET /api/courses` - Access course information
- `GET /api/grades` - Retrieve grade data
- `GET /api/submissions` - Get submission details
- `GET /api/attendance` - Access attendance records

### Analytics
- `GET /api/analytics/performance` - Student performance metrics
- `GET /api/analytics/engagement` - Engagement analytics
- `GET /api/analytics/trends` - Trend analysis

## Architecture

### Core Components

1. **OAuth2 Authentication Layer**
   - Platform-specific OAuth handlers
   - Token management and refresh
   - Secure credential storage

2. **Data Extraction Layer**
   - Platform adapters for Moodle and Canvas
   - API rate limiting and pagination
   - Incremental sync with timestamp tracking

3. **Data Normalization Layer**
   - Common data model transformation
   - Field mapping between platforms
   - Data validation and cleaning

4. **Storage Layer**
   - PostgreSQL with optimized schema
   - Change tracking and audit logs
   - Efficient indexing for queries

5. **API Layer**
   - RESTful endpoints with validation
   - Authentication and authorization
   - Rate limiting and caching

### Data Flow
```
LMS Platform → OAuth2 → Data Extraction → Normalization → Storage → REST API
```

## Database Schema

### Core Tables
- `students` - Unified student records
- `courses` - Course catalog and metadata
- `grade_items` - Assignment and assessment definitions
- `grades` - Grade records with rubric scores
- `submissions` - Assignment submissions and files
- `attendance_records` - Attendance and participation data
- `sync_logs` - Audit trail of sync operations
- `oauth_tokens` - Encrypted OAuth token storage

### Key Features
- UUID primary keys for security
- JSONB fields for flexible metadata
- Composite indexes for performance
- Full-text search capabilities
- Automated timestamp tracking

## Scheduling and Automation

### Default Scheduled Tasks
- **Main Sync**: Runs every 60 minutes (configurable)
- **Health Checks**: Every 5 minutes
- **Database Cleanup**: Daily at 2 AM
- **Token Refresh**: Every 6 hours

### Custom Scheduling
```javascript
// Add custom scheduled task via API
schedulerService.registerTask('custom-task', {
  schedule: '0 */2 * * *', // Every 2 hours
  handler: async () => {
    // Custom sync logic
  },
  description: 'Custom data sync task'
});
```

## Monitoring and Logging

### Structured Logging
- JSON format with correlation IDs
- Log levels: debug, info, warn, error
- Separate log files by component
- Automatic log rotation

### Metrics and Health Checks
- Database connection pool monitoring
- API response time tracking
- Sync success rate monitoring
- Token expiry alerts

## Security

### Data Protection
- OAuth tokens encrypted at rest
- HTTPS enforcement for all communications
- SQL injection prevention
- Rate limiting and DDoS protection

### Access Control
- JWT-based API authentication
- Role-based access control
- API key management
- Comprehensive audit logging

## Development

### Running Tests
```bash
npm test                    # Run all tests
npm run test:watch        # Run tests in watch mode
npm run test:coverage     # Generate coverage report
```

### Code Quality
```bash
npm run lint              # Lint code
npm run lint:fix          # Fix linting issues
```

### Database Operations
```bash
npm run migrate           # Run database migrations
npm run migrate:rollback  # Rollback last migration
npm run seed             # Seed test data
```

## Deployment

### Docker Support
```dockerfile
# Build
docker build -t lms-connector .

# Run with environment variables
docker run -p 3000:3000 --env-file .env lms-connector
```

### Environment Configuration
- **Development**: Local PostgreSQL, debug logging
- **Staging**: Mirror production with sample data
- **Production**: High-availability PostgreSQL, monitoring

## Troubleshooting

### Common Issues

1. **OAuth Authentication Fails**
   - Verify client credentials in `.env`
   - Check callback URLs in LMS configuration
   - Ensure time synchronization

2. **Database Connection Errors**
   - Verify PostgreSQL is running
   - Check connection parameters in `.env`
   - Ensure database exists and migrations are run

3. **Sync Failures**
   - Check sync logs for error details
   - Verify API access tokens are valid
   - Monitor rate limits

### Log Analysis
```bash
# View recent sync logs
tail -f logs/sync-$(date +%Y-%m-%d).log

# Monitor API requests
tail -f logs/combined-$(date +%Y-%m-%d).log | grep "HTTP Request"
```

## Contributing

1. Fork the repository
2. Create feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Support

For support and questions:
- Create an issue in the repository
- Review the [API documentation](docs/api.md)
- Check the [troubleshooting guide](docs/troubleshooting.md)

---

**Version**: 1.0.0
**Last Updated**: 2024-01-15
**Node.js**: 18+
**PostgreSQL**: 12+