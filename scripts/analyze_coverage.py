import json
import os

with open('coverage/coverage-summary.json') as f:
    data = json.load(f)

files = []
for path, cov in data.items():
    if path == 'total':
        continue
    lines = cov['lines']
    stmts = cov['statements']
    # Normalize and shorten path
    short = path.replace(os.sep, '/')
    idx = short.find('chrome-extension-app/')
    if idx >= 0:
        short = short[idx + len('chrome-extension-app/'):]
    files.append((short, stmts['pct'], lines['pct'], lines['total'], lines['covered']))

files.sort(key=lambda x: x[3] - x[4], reverse=True)

print('TOP 40 FILES BY UNCOVERED LINES:')
print(f'{"File":<80} {"Stmt%":>6} {"Line%":>6} {"Total":>6} {"Cov":>5} {"Uncov":>6}')
print('-' * 112)
for f, sp, lp, total, covered in files[:40]:
    print(f'{f:<80} {sp:>5.0f}% {lp:>5.0f}% {total:>6} {covered:>5} {total-covered:>6}')

total_data = data['total']
print(f'\nOverall: {total_data["statements"]["pct"]}% stmts, {total_data["lines"]["pct"]}% lines')
print(f'Total lines: {total_data["lines"]["total"]}, Covered: {total_data["lines"]["covered"]}')

# Now show files that SHOULD have coverage from our new tests
print('\n\n=== PHASE 1-4 TARGET FILES ===')
targets = [
    'src/shared/services/problem/problemNormalizerHelpers.js',
    'src/shared/services/problem/problemServiceHelpers.js',
    'src/shared/services/problem/problemNormalizer.js',
    'src/shared/services/schedule/scheduleService.js',
    'src/shared/services/problem/problemServiceSession.js',
    'src/shared/db/stores/problems.js',
    'src/shared/db/stores/standard_problems.js',
    'src/shared/db/stores/tag_mastery.js',
    'src/shared/db/stores/attempts.js',
    'src/shared/services/storage/storageService.js',
    'src/shared/services/schedule/recalibrationService.js',
    'src/shared/services/schedule/recalibrationHelpers.js',
    'src/shared/services/monitoring/crashReporter.js',
    'src/shared/services/monitoring/ErrorReportService.js',
    'src/shared/utils/performance/PerformanceMonitor.js',
    'src/shared/utils/logging/logger.js',
    'src/shared/db/stores/problem_relationships.js',
]

print(f'{"File":<65} {"Stmt%":>6} {"Line%":>6} {"Total":>6} {"Cov":>5} {"Uncov":>6}')
print('-' * 100)
for target in targets:
    found = False
    for f, sp, lp, total, covered in files:
        if target in f:
            print(f'{f:<65} {sp:>5.0f}% {lp:>5.0f}% {total:>6} {covered:>5} {total-covered:>6}')
            found = True
            break
    if not found:
        print(f'{target:<65} NOT IN COVERAGE REPORT')
