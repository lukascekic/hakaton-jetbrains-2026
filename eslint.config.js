// Lint for sim/ only (docs/arhitektura.md, section 2): no clock, no outside
// randomness, no fractions. Order 04-1 may tighten this; it may not loosen it.
import tseslint from 'typescript-eslint';

export default tseslint.config({
  files: ['sim/src/**/*.ts'],
  extends: [tseslint.configs.base],
  rules: {
    'no-restricted-globals': ['error', 'Date', 'performance', 'crypto', 'window', 'document', 'process', 'setTimeout', 'setInterval'],
    'no-restricted-properties': ['error',
      ...['random', 'sin', 'cos', 'tan', 'atan', 'atan2', 'pow', 'sqrt', 'exp', 'log', 'hypot', 'floor', 'ceil', 'round', 'trunc', 'cbrt', 'fround']
        .map((property) => ({ object: 'Math', property })),
    ],
    'no-restricted-syntax': ['error',
      { selector: "BinaryExpression[operator='/']", message: 'Use idiv().' },
      { selector: "AssignmentExpression[operator='/=']", message: 'Use idiv().' },
      { selector: "BinaryExpression[operator='**']", message: 'No powers in sim/.' },
      { selector: "BinaryExpression[operator='*']", message: 'Use Math.imul().' },
      { selector: "AssignmentExpression[operator='*=']", message: 'Use Math.imul().' },
      { selector: 'Literal[raw=/\\./]', message: 'No fractional literals in sim/.' },
      { selector: 'ImportDeclaration', message: 'sim/ imports nothing.' },
    ],
  },
});
