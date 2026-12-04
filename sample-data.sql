-- Sample data for The Scholar School admin dashboard.
-- All sample enquiry IDs start with TSS-SAMPLE- so they are easy to remove:
--   DELETE FROM enquiries WHERE id LIKE 'TSS-SAMPLE-%';
-- Safe to run more than once (INSERT IGNORE skips rows that already exist).

USE the_scholar_school;

INSERT IGNORE INTO enquiries
  (id, parent_name, phone, email, grade, source, message, status, notes, created_at)
VALUES
('TSS-SAMPLE-0001', 'Ramesh Kumar',      '+91 98765 43210', 'ramesh.kumar@example.com',  'Montessori (Pre-KG – UKG)',   'Apply for Admission (2027–28)',  'Looking for Pre-KG admission for my daughter, age 3.', 'New',             '', NOW() - INTERVAL 1 DAY),
('TSS-SAMPLE-0002', 'Lakshmi Narayanan', '+91 99445 11223', 'lakshmi.n@example.com',     'Primary (1–5)',               'Apply for Admission (2027–28)',  'Interested in the IB primary programme for Class 2.',  'Contacted',       'Called on Monday; sent fee structure.', NOW() - INTERVAL 3 DAY),
('TSS-SAMPLE-0003', 'Anitha Selvam',     '+91 90030 77881', 'anitha.selvam@example.com', 'Secondary (6–10)',            'Schedule a School Tour (2027–28)', 'Would like to visit the campus and labs this Saturday.', 'Visit Scheduled', 'Tour booked Saturday 10:30 AM.', NOW() - INTERVAL 4 DAY),
('TSS-SAMPLE-0004', 'Mohammed Irfan',    '+91 98940 55672', 'irfan.m@example.com',       'Senior Secondary (11–12)',    'Apply for Admission (2027–28)',  'Need details on PCB with NEET integration and hostel.', 'Admitted',        'Documents verified. Seat confirmed.', NOW() - INTERVAL 8 DAY),
('TSS-SAMPLE-0005', 'Priya Venkatesh',   '+91 97895 33490', 'priya.v@example.com',       'Montessori (Pre-KG – UKG)',   'Schedule a School Tour (2027–28)', 'Please arrange a tour for UKG admission.',             'New',             '', NOW() - INTERVAL 2 HOUR),
('TSS-SAMPLE-0006', 'Suresh Babu',       '+91 94430 90125', 'suresh.babu@example.com',   'Secondary (6–10)',            'Apply for Admission (2027–28)',  'Relocating to Puducherry; need Class 8 CBSE seat.',     'Contacted',       'Waiting for transfer certificate.', NOW() - INTERVAL 6 DAY),
('TSS-SAMPLE-0007', 'Divya Raghavan',    '+91 96004 21877', 'divya.r@example.com',       'Primary (1–5)',               'Apply for Admission (2027–28)',  'Enquiry closed: family moved to another city.',         'Closed',          'Parent informed us they relocated.', NOW() - INTERVAL 15 DAY),
('TSS-SAMPLE-0008', 'Karthik Subramani', '+91 98410 66034', 'karthik.s@example.com',     'Senior Secondary (11–12)',    'Schedule a School Tour (2027–28)', 'Interested in Commerce stream and boarding facility.', 'Visit Scheduled', 'Visit on Friday 3 PM.', NOW() - INTERVAL 5 DAY),
('TSS-SAMPLE-0009', 'Meena Krishnan',    '+91 99620 18455', 'meena.k@example.com',       'Not specified',               'Contact Us Inquiry',             'What are the school bus routes towards Villianur?',     'New',             '', NOW() - INTERVAL 5 HOUR),
('TSS-SAMPLE-0010', 'Arun Prakash',      '+91 98843 72019', 'arun.p@example.com',        'Not specified',               'Contact Us Inquiry',             'Is a walk-in visit possible without an appointment?',   'Contacted',       'Replied by phone: office open 9 AM to 4 PM.', NOW() - INTERVAL 2 DAY);
