/* =====================================================================
   25_linea_base_tareas.sql – Tareas de cada actividad de la línea base
   Idempotente: se puede ejecutar más de una vez.

   En el documento de línea base cada fila es una ACTIVIDAD de un REQUERIMIENTO (matriz MC-SNIFFS) y trae las TAREAS
   que hay que cumplir para lograrla (p. ej. «a) Solicitud con carácter de declaración jurada (Anexo 01)»,
   «3) Desarrollar el requerimiento funcional: Evaluación de solicitud inicial…»).

   tareas   JSON: lista de textos, en el orden del documento (NULL = la actividad no detalla tareas)

   Instalación: después de 24 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.linea_base_entregable', 'tareas') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD tareas NVARCHAR(MAX) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'linea_base_entregable' AND origen = 'SCRIPT' AND motivo = N'Tareas de la línea base (25_linea_base_tareas.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'linea_base_entregable', 'MODIFICAR', N'{"columnas":["tareas"]}',
            N'Tareas de la línea base (25_linea_base_tareas.sql)', 'SCRIPT');
GO
