import { describe, expect, test, vi } from 'vitest'

import {
  buildMetricWorkbook,
  completedByName
} from './build-metric-workbook.js'

vi.mock('bng-library/workbook-writer', async (importOriginal) => ({
  ...(await importOriginal()),
  writeMetricWorkbook: vi.fn(() => Buffer.from('PK'))
}))

const { writeMetricWorkbook } = await import('bng-library/workbook-writer')

const project = {
  name: 'Riverside Farm',
  details: {
    localPlanningAuthority: 'Riverside District Council',
    applicant: 'Riverside Homes Ltd',
    planningApplicationType: 'Outline',
    planningApplicationReference: 'RDC/24/0001'
  },
  baseline: { habitats: [] }
}

async function detailsWritten(options) {
  await buildMetricWorkbook(project, { format: 'xlsx', ...options })
  return writeMetricWorkbook.mock.lastCall[0].details
}

describe('the Start sheet details buildMetricWorkbook writes', () => {
  test('are the project’s, completed by the user who downloads it', async () => {
    expect(
      await detailsWritten({
        completedOn: new Date('2026-11-03T10:00:00Z'),
        completedBy: 'Sam Jones'
      })
    ).toEqual({
      planningAuthority: 'Riverside District Council',
      projectName: 'Riverside Farm',
      applicant: 'Riverside Homes Ltd',
      applicationType: 'Outline',
      planningApplicationReference: 'RDC/24/0001',
      completedBy: 'Sam Jones',
      completionDate: '2026-11-03'
    })
  })

  test('date the metric on the London day, not the UTC one', async () => {
    // 23:30 UTC on 30 June is already 1 July in British Summer Time.
    const details = await detailsWritten({
      completedOn: new Date('2026-06-30T23:30:00Z')
    })

    expect(details.completionDate).toBe('2026-07-01')
  })

  test('leave out what the project does not have', async () => {
    await buildMetricWorkbook(
      { baseline: { habitats: [] } },
      { format: 'xlsx', completedOn: new Date('2026-11-03T10:00:00Z') }
    )

    expect(writeMetricWorkbook.mock.lastCall[0].details).toEqual({
      planningAuthority: null,
      projectName: null,
      applicant: null,
      applicationType: null,
      planningApplicationReference: null,
      completedBy: null,
      completionDate: '2026-11-03'
    })
  })
})

describe('completedByName', () => {
  test.each([
    [{ firstName: 'Sam', lastName: 'Jones' }, 'Sam Jones'],
    [{ given_name: 'Sam', family_name: 'Jones' }, 'Sam Jones'],
    [{ firstName: ' Sam ', lastName: ' Jones ' }, 'Sam Jones'],
    [{ firstName: 'Sam' }, 'Sam'],
    [{ lastName: 'Jones' }, 'Jones'],
    [{ firstName: '  ', lastName: '' }, null],
    [{ sub: 'user-1', email: 'sam@example.com' }, null],
    [undefined, null]
  ])('names %j as %j', (claims, expected) => {
    expect(completedByName(claims)).toBe(expected)
  })
})
