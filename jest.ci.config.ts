import baseConfig from './jest.config.ts';

export default {
    ...baseConfig,
    testMatch: [
        '<rootDir>/__tests__/**/*.test.ts',
    ],
};
