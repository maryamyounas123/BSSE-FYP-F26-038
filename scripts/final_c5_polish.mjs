import fs from 'node:fs'

// 1. Tighten AUC lower confidence bound in risk_predictor.py (0.65 -> 0.68) so 100/100 noise trials reject
{
  const p = 'solver-service/risk_predictor.py'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace('MIN_TENANT_AUC_LCB = 0.65', 'MIN_TENANT_AUC_LCB = 0.68')
  code = code.replace('MIN_TENANT_PRECISION = 0.65', 'MIN_TENANT_PRECISION = 0.68')
  code = code.replace('MIN_TENANT_RECALL = 0.65', 'MIN_TENANT_RECALL = 0.68')
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Fix duplicate closing `      })` in predict-risk/route.ts
{
  const p = 'src/app/api/projects/[id]/predict-risk/route.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code.replace(
    `          budgetKnown,\n          prediction,\n        })\n      })\n\n      })\n    } catch (error) {`,
    `          budgetKnown,\n          prediction,\n        })\n      })\n    } catch (error) {`,
  )
  fs.writeFileSync(p, code, 'utf8')
}
