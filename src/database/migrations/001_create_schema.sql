-- LMS Connector Database Schema
-- Educational Data Synchronization Microservice

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Create custom types
CREATE TYPE platform_type AS ENUM ('moodle', 'canvas');
CREATE TYPE sync_status AS ENUM ('pending', 'in_progress', 'completed', 'failed');
CREATE TYPE log_level AS ENUM ('info', 'warn', 'error', 'debug');

-- LMS Configurations Table
CREATE TABLE lms_configurations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform platform_type NOT NULL,
    name VARCHAR(255) NOT NULL,
    base_url VARCHAR(500) NOT NULL,
    client_id VARCHAR(255) NOT NULL,
    client_secret_encrypted TEXT NOT NULL,
    api_token_encrypted TEXT,
    redirect_uri VARCHAR(500) NOT NULL,
    enabled BOOLEAN DEFAULT true,
    sync_preferences JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_sync_at TIMESTAMP WITH TIME ZONE,
    UNIQUE(platform, name)
);

-- Students Table
CREATE TABLE students (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    student_id VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    first_name VARCHAR(255) NOT NULL,
    last_name VARCHAR(255) NOT NULL,
    external_ids JSONB DEFAULT '{}',
    enrollment_date DATE,
    active BOOLEAN DEFAULT true,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Courses Table
CREATE TABLE courses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    course_code VARCHAR(100) NOT NULL UNIQUE,
    title VARCHAR(500) NOT NULL,
    external_ids JSONB DEFAULT '{}',
    semester VARCHAR(100),
    start_date DATE,
    end_date DATE,
    instructor VARCHAR(255),
    description TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Grade Items Table
CREATE TABLE grade_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    category VARCHAR(255),
    max_score DECIMAL(10,2) NOT NULL,
    weight DECIMAL(5,4),
    due_date TIMESTAMP WITH TIME ZONE,
    external_ids JSONB DEFAULT '{}',
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Submissions Table
CREATE TABLE submissions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    grade_item_id UUID NOT NULL REFERENCES grade_items(id) ON DELETE CASCADE,
    submitted_at TIMESTAMP WITH TIME ZONE,
    file_attachments JSONB DEFAULT '[]',
    text_content TEXT,
    submission_status VARCHAR(50),
    plagiarism_score DECIMAL(5,2),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(student_id, grade_item_id)
);

-- Grades Table
CREATE TABLE grades (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    grade_item_id UUID NOT NULL REFERENCES grade_items(id) ON DELETE CASCADE,
    score DECIMAL(10,2) NOT NULL,
    percentage DECIMAL(5,2),
    graded_at TIMESTAMP WITH TIME ZONE,
    graded_by VARCHAR(255),
    feedback TEXT,
    rubric_scores JSONB DEFAULT '{}',
    grade_status VARCHAR(50),
    external_ids JSONB DEFAULT '{}',
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(student_id, grade_item_id)
);

-- Attendance Records Table
CREATE TABLE attendance_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    attendance_date DATE NOT NULL,
    status VARCHAR(50) NOT NULL,
    participation_score DECIMAL(5,2),
    engagement_indicators JSONB DEFAULT '{}',
    session_duration_minutes INTEGER,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(student_id, course_id, attendance_date)
);

-- Sync Logs Table
CREATE TABLE sync_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform platform_type NOT NULL,
    sync_type VARCHAR(100) NOT NULL,
    status sync_status NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    completed_at TIMESTAMP WITH TIME ZONE,
    records_processed INTEGER DEFAULT 0,
    records_success INTEGER DEFAULT 0,
    records_failed INTEGER DEFAULT 0,
    error_message TEXT,
    error_details JSONB DEFAULT '{}',
    performance_metrics JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- OAuth Tokens Table
CREATE TABLE oauth_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform platform_type NOT NULL,
    configuration_id UUID NOT NULL REFERENCES lms_configurations(id) ON DELETE CASCADE,
    access_token_encrypted TEXT NOT NULL,
    refresh_token_encrypted TEXT,
    token_type VARCHAR(50) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    scope TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(configuration_id)
);

-- Create indexes for performance optimization

-- LMS Configurations
CREATE INDEX idx_lms_configurations_platform_enabled ON lms_configurations(platform, enabled);
CREATE INDEX idx_lms_configurations_last_sync ON lms_configurations(last_sync_at);

-- Students
CREATE INDEX idx_students_email ON students(email);
CREATE INDEX idx_students_student_id ON students(student_id);
CREATE INDEX idx_students_active ON students(active);
CREATE INDEX idx_students_external_ids ON students USING GIN(external_ids);

-- Courses
CREATE INDEX idx_courses_code ON courses(course_code);
CREATE INDEX idx_courses_semester ON courses(semester);
CREATE INDEX idx_courses_dates ON courses(start_date, end_date);
CREATE INDEX idx_courses_external_ids ON courses USING GIN(external_ids);

-- Grade Items
CREATE INDEX idx_grade_items_course ON grade_items(course_id);
CREATE INDEX idx_grade_items_due_date ON grade_items(due_date);
CREATE INDEX idx_grade_items_external_ids ON grade_items USING GIN(external_ids);

-- Submissions
CREATE INDEX idx_submissions_student ON submissions(student_id);
CREATE INDEX idx_submissions_grade_item ON submissions(grade_item_id);
CREATE INDEX idx_submissions_date ON submissions(submitted_at);
CREATE INDEX idx_submissions_status ON submissions(submission_status);
CREATE INDEX idx_submissions_student_grade_item ON submissions(student_id, grade_item_id);

-- Grades
CREATE INDEX idx_grades_student ON grades(student_id);
CREATE INDEX idx_grades_grade_item ON grades(grade_item_id);
CREATE INDEX idx_grades_score ON grades(score);
CREATE INDEX idx_grades_graded_at ON grades(graded_at);
CREATE INDEX idx_grades_student_grade_item ON grades(student_id, grade_item_id);

-- Attendance Records
CREATE INDEX idx_attendance_student ON attendance_records(student_id);
CREATE INDEX idx_attendance_course ON attendance_records(course_id);
CREATE INDEX idx_attendance_date ON attendance_records(attendance_date);
CREATE INDEX idx_attendance_status ON attendance_records(status);
CREATE INDEX idx_attendance_student_course_date ON attendance_records(student_id, course_id, attendance_date);

-- Sync Logs
CREATE INDEX idx_sync_logs_platform ON sync_logs(platform);
CREATE INDEX idx_sync_logs_status ON sync_logs(status);
CREATE INDEX idx_sync_logs_started_at ON sync_logs(started_at);
CREATE INDEX idx_sync_logs_type_status ON sync_logs(sync_type, status);

-- OAuth Tokens
CREATE INDEX idx_oauth_tokens_platform ON oauth_tokens(platform);
CREATE INDEX idx_oauth_tokens_configuration ON oauth_tokens(configuration_id);
CREATE INDEX idx_oauth_tokens_expires_at ON oauth_tokens(expires_at);

-- Create updated_at trigger function
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create triggers for updated_at columns
CREATE TRIGGER update_lms_configurations_updated_at
    BEFORE UPDATE ON lms_configurations
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_students_updated_at
    BEFORE UPDATE ON students
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_courses_updated_at
    BEFORE UPDATE ON courses
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_grade_items_updated_at
    BEFORE UPDATE ON grade_items
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_submissions_updated_at
    BEFORE UPDATE ON submissions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_grades_updated_at
    BEFORE UPDATE ON grades
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_attendance_records_updated_at
    BEFORE UPDATE ON attendance_records
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_oauth_tokens_updated_at
    BEFORE UPDATE ON oauth_tokens
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();