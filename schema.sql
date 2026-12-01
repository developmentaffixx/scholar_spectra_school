CREATE DATABASE IF NOT EXISTS the_scholar_school
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE the_scholar_school;

CREATE TABLE IF NOT EXISTS enquiries (
  id VARCHAR(32) PRIMARY KEY,
  parent_name VARCHAR(150) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) DEFAULT '',
  grade VARCHAR(120) NOT NULL,
  source VARCHAR(120) DEFAULT 'Apply for Admission (2027–28)',
  message TEXT,
  status ENUM('New', 'Contacted', 'Visit Scheduled', 'Admitted', 'Closed') DEFAULT 'New',
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS gallery_photos (
  id VARCHAR(40) PRIMARY KEY,
  category VARCHAR(80) NOT NULL,
  year VARCHAR(16) DEFAULT '',
  caption VARCHAR(200) NOT NULL,
  src LONGTEXT NOT NULL,
  cloudinary_public_id VARCHAR(255) DEFAULT '',
  width INT DEFAULT 1280,
  height INT DEFAULT 853,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

