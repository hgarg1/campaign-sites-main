/**
 * Jest Configuration for Admin Portal Unit Tests
 * Testing library: React Testing Library
 * Runner: Jest
 */

module.exports = {
  displayName: 'admin-portal-tests',
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts?(x)', '**/?(*.)+(spec|test).ts?(x)'],
  // PW-213: the pipeline integration tests run under vitest (vitest.pipeline.config.mts).
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/__pipeline__/'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],

  // Module resolution
  moduleNameMapper: {
    '^@/components/(.*)$': '<rootDir>/src/components/$1',
    '^@/lib/(.*)$': '<rootDir>/src/lib/$1',
    '^@/app/(.*)$': '<rootDir>/src/app/$1',
    '^@/workflows/(.*)$': '<rootDir>/src/workflows/$1',
    '^@/content/(.*)$': '<rootDir>/src/content/$1',
    // The shared client (packages/database), used by @campaignsites/provisioning-core, resolves
    // to the web app's own module, so jest.mock('@/lib/database') covers the package as well.
    '^@campaignsites/database$': '<rootDir>/src/lib/database',
    // ESM-only Workflow SDK: CommonJS stand-ins (jest-stubs/).
    '^workflow$': '<rootDir>/jest-stubs/workflow.js',
    '^workflow/api$': '<rootDir>/jest-stubs/workflow-api.js',
    '^server-only$': '<rootDir>/jest-stubs/server-only.js',
    '^expo-server-sdk$': '<rootDir>/jest-stubs/expo-server-sdk.js',
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },

  // Setup files
  setupFilesAfterEach: [],
  setupFilesAfterFramework: [],

  // Transform files — include .js setup file so ESM imports work
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: {
        jsx: 'react-jsx',
      },
    }],
    '^.+\\.jsx?$': ['ts-jest', {
      tsconfig: {
        allowJs: true,
        jsx: 'react-jsx',
      },
    }],
  },

  // Coverage configuration
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/*.stories.tsx',
    '!src/app/**/*.tsx', // Exclude app directory (Next.js pages)
  ],

  coveragePathIgnorePatterns: [
    '/node_modules/',
    '/.next/',
    '/dist/',
  ],

  coverageThreshold: {
    global: {
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    },
  },

  // Globals
  globals: {
    'ts-jest': {
      isolatedModules: true,
    },
  },

  // Test timeout
  testTimeout: 10000,

  // Verbose output
  verbose: true,
};
