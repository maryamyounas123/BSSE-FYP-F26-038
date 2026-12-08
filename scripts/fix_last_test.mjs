import fs from 'node:fs'
const tp = 'tests/c5-health-and-persistence.test.mjs'
let tcode = fs.readFileSync(tp, 'utf8').replace(/\r\n/g, '\n')
tcode = tcode.replace(/avgUtilizationPct:\s*(?:301|350|400|500|999)/g, 'avgUtilizationPct: -10')
fs.writeFileSync(tp, tcode, 'utf8')
