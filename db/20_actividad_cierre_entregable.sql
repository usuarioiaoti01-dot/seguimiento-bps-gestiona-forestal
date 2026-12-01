/* =====================================================================
   20_actividad_cierre_entregable.sql – Actividades concluidas por la presentación de su entregable
   Idempotente: se puede ejecutar más de una vez.

   sgf.actividad.cierre_entregable   NULL = se concluyó (o no) por su propio avance.
     REGULARIZACION  el proyecto se registró con el servicio ya iniciado y el entregable (su hito) ya estaba presentado
                     cuando se aprobó el plan: la actividad queda concluida y el profesional no puede modificarla.
     PRESENTACION    al presentarse el entregable, la actividad seguía pendiente y quedó concluida en esa fecha.
   Lo escribe solo el sistema (servicio.js); si un Jefe de Proyecto o el Administrador reabre la actividad, se limpia.
   Instalación: después de 19 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.actividad', 'cierre_entregable') IS NULL
    ALTER TABLE sgf.actividad ADD cierre_entregable VARCHAR(20) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_actividad_cierre_entregable')
    ALTER TABLE sgf.actividad ADD CONSTRAINT CK_actividad_cierre_entregable CHECK (cierre_entregable IS NULL OR cierre_entregable IN ('REGULARIZACION', 'PRESENTACION'));
GO

PRINT 'db/20: cierre_entregable listo.';
GO
