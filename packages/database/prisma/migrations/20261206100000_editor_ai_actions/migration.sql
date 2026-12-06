-- PW-215: the editor's per-section AI actions get a stage row each, for their LLMLog rows and spend.

-- AlterEnum
ALTER TYPE "BuildStage" ADD VALUE 'EDITOR';
