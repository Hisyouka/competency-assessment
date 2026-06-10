const express = require('express');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

const ADMIN_PASSWORD = 'YKMS8888';

// Middleware
app.use(express.json({ limit: '5mb' }));
app.use(express.static(__dirname));

// ========== INIT DATABASE ==========
async function initDB() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS records (
        id VARCHAR(50) PRIMARY KEY,
        assess_type VARCHAR(20),
        evaluator VARCHAR(100),
        emp_name VARCHAR(100),
        eval_date VARCHAR(20),
        avg_comp VARCHAR(20),
        avg_potential VARCHAR(20),
        grid_position VARCHAR(20),
        grid_name VARCHAR(50),
        comp_scores TEXT,
        pot_scores TEXT,
        full_data TEXT,
        created_at VARCHAR(30),
        updated_at VARCHAR(30)
      )
    `);
    console.log('Database initialized');
  } catch (err) {
    console.error('DB init error:', err.message);
  }
}

// ========== AUTH ==========
function requireAuth(req, res, next) {
  const password = req.headers['x-auth'] || req.query.pwd || '';
  if (password === ADMIN_PASSWORD) return next();
  res.status(401).json({ error: '密码错误，无操作权限' });
}

// ========== API ==========
app.post('/api/verify', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ ok: true });
  } else {
    res.status(401).json({ ok: false, error: '密码错误' });
  }
});

// Submit assessment (no auth needed)
app.post('/api/submit', async (req, res) => {
  try {
    const data = req.body;
    if (!data.evaluator) {
      return res.status(400).json({ error: '请填写填表人' });
    }
    
    const id = data.id || ('rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
    const now = new Date().toISOString();
    
    const gridPos = data.gridPos || {};
    const gridPosKey = gridPos.compLv ? (gridPos.compLv + '-' + gridPos.potLv) : '';
    const names = {
      '高-高': '9-明星人才', '高-中': '8-绩效之星', '高-低': '7-熟练员工',
      '中-高': '6-潜力之星', '中-中': '5-中坚力量', '中-低': '4-基本胜任',
      '低-高': '3-待发展员工', '低-中': '2-差距员工', '低-低': '1-问题员工'
    };

    const record = {
      id,
      assess_type: data.assessType || '',
      evaluator: data.evaluator || '',
      emp_name: data.empName || '',
      eval_date: data.evalDate || '',
      avg_comp: data.avgComp || '',
      avg_potential: data.avgPotential || '',
      grid_position: gridPosKey,
      grid_name: names[gridPosKey] || '',
      comp_scores: JSON.stringify(data.compScores || []),
      pot_scores: JSON.stringify(data.potScores || []),
      full_data: JSON.stringify(data),
      created_at: data.createdAt || now,
      updated_at: data.updatedAt || now
    };

    // Upsert (insert or update)
    await pool.query(`
      INSERT INTO records (
        id, assess_type, evaluator, emp_name, eval_date, 
        avg_comp, avg_potential, grid_position, grid_name,
        comp_scores, pot_scores, full_data, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        assess_type = EXCLUDED.assess_type,
        evaluator = EXCLUDED.evaluator,
        emp_name = EXCLUDED.emp_name,
        eval_date = EXCLUDED.eval_date,
        avg_comp = EXCLUDED.avg_comp,
        avg_potential = EXCLUDED.avg_potential,
        grid_position = EXCLUDED.grid_position,
        grid_name = EXCLUDED.grid_name,
        comp_scores = EXCLUDED.comp_scores,
        pot_scores = EXCLUDED.pot_scores,
        full_data = EXCLUDED.full_data,
        updated_at = EXCLUDED.updated_at
    `, [record.id, record.assess_type, record.evaluator, record.emp_name, record.eval_date,
        record.avg_comp, record.avg_potential, record.grid_position, record.grid_name,
        record.comp_scores, record.pot_scores, record.full_data, record.created_at, record.updated_at]);

    res.json({ ok: true, id: id, message: '提交成功' });
  } catch (err) {
    console.error('Submit error:', err);
    res.status(500).json({ error: '提交失败: ' + err.message });
  }
});

// Get all records (auth required)
app.get('/api/records', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM records ORDER BY created_at DESC');
    const summary = result.rows.map(r => ({
      id: r.id,
      assess_type: r.assess_type,
      evaluator: r.evaluator,
      emp_name: r.emp_name,
      eval_date: r.eval_date,
      avg_comp: r.avg_comp,
      avg_potential: r.avg_potential,
      grid_position: r.grid_position,
      grid_name: r.grid_name,
      comp_scores: r.comp_scores,
      pot_scores: r.pot_scores,
      created_at: r.created_at
    }));
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single record full data (auth required)
app.get('/api/record/:id', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM records WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: '记录不存在' });
    res.json(JSON.parse(result.rows[0].full_data));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete single record (auth required)
app.delete('/api/record/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM records WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Clear all records (auth required)
app.delete('/api/clear', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM records');
    res.json({ ok: true, message: '已清空所有记录' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Count records (no auth)
app.get('/api/count', async (req, res) => {
  try {
    const result = await pool.query('SELECT COUNT(*) as count FROM records');
    res.json({ count: parseInt(result.rows[0].count) });
  } catch (err) {
    res.json({ count: 0 });
  }
});

// Serve index.html for root
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Start server
initDB().then(() => {
  app.listen(PORT, () => {
    console.log('服务器启动: http://localhost:' + PORT);
  });
});
