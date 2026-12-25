import tseslint from 'typescript-eslint';

/** Other modules may be imported only through their index, and never in a circle. */
function moduleBoundaries(forbiddenModules) {
  const patterns = [
    {
      regex: '(^|/)(catalog|booking|payment)/(?!index\\.js$)',
      message: "Import another module only through its index.js.",
    },
  ];
  if (forbiddenModules.length > 0) {
    patterns.push({
      regex: `(^|/)(${forbiddenModules.join('|')})/`,
      message: 'Dependencies go one way: payment -> booking -> catalog.',
    });
  }
  return { 'no-restricted-imports': ['error', { patterns }] };
}

export default tseslint.config(
  { ignores: ['dist'] },
  ...tseslint.configs.recommended,
  { files: ['src/**/*.ts'], rules: moduleBoundaries([]) },
  { files: ['src/modules/catalog/**/*.ts'], rules: moduleBoundaries(['booking', 'payment']) },
  { files: ['src/modules/booking/**/*.ts'], rules: moduleBoundaries(['payment']) },
  { files: ['src/shared/**/*.ts'], rules: moduleBoundaries(['catalog', 'booking', 'payment']) },
);
