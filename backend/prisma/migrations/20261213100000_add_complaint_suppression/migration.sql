-- Add the spam complaint category without changing existing suppression records.
ALTER TYPE "SuppressionReason" ADD VALUE IF NOT EXISTS 'COMPLAINT';
