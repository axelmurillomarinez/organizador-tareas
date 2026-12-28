import express, { Router } from 'express';
import { uploadPhoto, listPhotos, readPhoto, deletePhoto } from '../services/photos.service.js';

// Fotos de apuntes, temarios y perfil. Montado en /api/photos.
const router = Router();

// ?subject_id= o ?group_id=
router.get('/', async (req, res) => {
  res.json(await listPhotos(req.db, req.query));
});

// Sube una foto: el cuerpo es el JPEG tal cual (Content-Type: image/jpeg), el tipo va en la dirección:
// ?kind=subject&subject_id=… | ?kind=class&group_id=… | ?kind=profile
router.put('/', express.raw({ type: 'image/jpeg', limit: '600kb' }), async (req, res) => {
  res.status(201).json(await uploadPhoto(req.db, req.query, req.body));
});

// Los bytes de la foto. Con sesión y privada: el navegador la pide con fetch y la muestra con un blob.
router.get('/:id/file', async (req, res) => {
  const bytes = await readPhoto(req.db, req.params.id);
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' }).send(bytes);
});

router.delete('/:id', async (req, res) => {
  res.json(await deletePhoto(req.db, req.params.id));
});

export default router;
