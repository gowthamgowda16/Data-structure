const express = require('express');
const cors = require('cors');
const routeApi = require('./routes/route');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({ 
    message: 'GPS Route Finder API',
    endpoints: {
      route: 'POST /api/route',
      graph: 'GET /api/route/graph'
    }
  });
});

app.use('/api/route', routeApi);

app.listen(PORT, () => {
  console.log(`GPS Route Finder API running on http://localhost:${PORT}`);
});
