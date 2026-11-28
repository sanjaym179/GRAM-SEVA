CREATE DATABASE IF NOT EXISTS gram_seva_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE gram_seva_db;

CREATE TABLE IF NOT EXISTS users (
  user_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  mobile_number VARCHAR(20) NOT NULL,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'CITIZEN',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS complaints (
  complaint_id VARCHAR(32) PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  category VARCHAR(64) NOT NULL,
  priority VARCHAR(24) NOT NULL,
  location VARCHAR(250) NOT NULL,
  village_name VARCHAR(120) NOT NULL,
  image_path VARCHAR(255) NULL,
  user_id BIGINT NOT NULL,
  assigned_department VARCHAR(120) NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Submitted',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_complaints_user FOREIGN KEY (user_id) REFERENCES users(user_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS complaint_history (
  history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  complaint_id VARCHAR(32) NOT NULL,
  previous_status VARCHAR(32) NULL,
  new_status VARCHAR(32) NOT NULL,
  admin_remarks TEXT NULL,
  updated_by VARCHAR(120) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_history_complaint FOREIGN KEY (complaint_id)
    REFERENCES complaints(complaint_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE INDEX idx_complaints_status ON complaints(status);
CREATE INDEX idx_complaints_category ON complaints(category);
CREATE INDEX idx_complaints_village ON complaints(village_name);
CREATE INDEX idx_history_complaint_id ON complaint_history(complaint_id);
