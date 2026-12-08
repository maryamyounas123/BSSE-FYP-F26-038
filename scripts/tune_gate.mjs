import fs from 'node:fs'

let rp = fs.readFileSync('solver-service/risk_predictor.py', 'utf8')
rp = rp.replace('MODEL_VERSION = "gb-v3.0"', 'MODEL_VERSION = "gb-v3.1"')
rp = rp.replace('MIN_TENANT_HISTORY_ROWS = 15', 'MIN_TENANT_HISTORY_ROWS = 25')
rp = rp.replace('MIN_TENANT_CLASS_ROWS = 5', 'MIN_TENANT_CLASS_ROWS = 8')
rp = rp.replace('MIN_TENANT_ROC_AUC = 0.72', 'MIN_TENANT_ROC_AUC = 0.75')
rp = rp.replace('MAX_TENANT_BRIER = 0.23', 'MAX_TENANT_BRIER = 0.21')
rp = rp.replace(
    'if t_auc >= MIN_TENANT_ROC_AUC and t_brier <= MAX_TENANT_BRIER and t_mae <= MAX_COST_MAE:',
    'if t_auc >= MIN_TENANT_ROC_AUC and t_prec >= 0.65 and t_rec >= 0.65 and t_brier <= MAX_TENANT_BRIER and t_mae <= MAX_COST_MAE:'
)
fs.writeFileSync('solver-service/risk_predictor.py', rp, 'utf8')

let tp = fs.readFileSync('solver-service/test_risk_predictor.py', 'utf8')
tp = tp.replace('_make_informative_history(24)', '_make_informative_history(28)')
tp = tp.replace('for n in (15, 20, 30, 60):', 'for n in (15, 25, 35, 60):')
fs.writeFileSync('solver-service/test_risk_predictor.py', tp, 'utf8')
