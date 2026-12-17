export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Códigos de error de PostgREST / Postgres → respuesta HTTP
const MAPPED = {
  PGRST116: [404, 'Recurso no encontrado'], // .single() sin filas (o fila oculta por RLS)
  '22P02': [400, 'Identificador o dato con formato inválido'],
  '23503': [400, 'Referencia inválida'],
  '23505': [409, 'Registro duplicado'],
  '23514': [400, 'Datos inválidos'],
  '42501': [403, 'Acción no permitida'],
};

export function fromSupabase(error) {
  // Tope por cuenta (ver «Topes por cuenta» en db/schema.sql): el mensaje ya viene en español de la base.
  if (error.code === '54000') return new HttpError(422, error.message);
  const [status, message] = MAPPED[error.code] ?? [500, error.message];
  return new HttpError(status, message);
}

// Recibe { data, error } de una consulta de Supabase: lanza si hay error, si no devuelve data.
export function unwrap({ data, error }) {
  if (error) throw fromSupabase(error);
  return data;
}
