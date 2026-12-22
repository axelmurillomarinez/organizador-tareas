import { Router } from 'express';
import { forgetToken } from '../middleware/auth.js';
import { exportMyData } from '../services/export.service.js';
import { deleteAccount } from '../services/online.service.js';

// Cuenta de la persona. Montado en /api/account.
const router = Router();

// Borra la cuenta y todos sus datos (no se puede deshacer). Cuerpo: { confirm: 'BORRAR', password }.
// Es POST y no DELETE porque la confirmación y la contraseña viajan en el cuerpo de la petición.
router.post('/delete', async (req, res) => {
  const result = await deleteAccount(req.db, req.body ?? {});
  // La cuenta ya no existe: el token deja de servir, así que se quita de la memoria del servidor
  forgetToken(req.headers.authorization.split(' ')[1]);
  res.json(result);
});

// «Descargar mis datos»: todo lo propio en un JSON. Lleva el correo, así que no se guarda en cachés.
router.get('/export', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await exportMyData(req.db, req.user));
});

export default router;
