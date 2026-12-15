-- Align user-account status with the C2 workspace lifecycle terminology.
-- Existing Inactive accounts remain unable to authenticate and are renamed Disabled.
UPDATE users SET status = 'Disabled' WHERE status = 'Inactive';
