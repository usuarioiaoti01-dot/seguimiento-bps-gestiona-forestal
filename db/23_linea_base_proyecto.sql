/* =====================================================================
   23_linea_base_proyecto.sql – Línea base del proyecto continuo
   Idempotente: se puede ejecutar más de una vez.

   Un PROYECTO CONTINUO (continuidad de uno anterior) se registra con un documento de línea base que sirve
   de guía y control cuando se incorporan los profesionales y se formulan sus planes. Al registrarlo aún no
   hay profesionales, así que los entregables de la línea base pasan a pertenecer al PROYECTO y se asignan a
   un profesional después:

   sgf.linea_base_entregable.proyecto_id   proyecto dueño (los existentes heredan el de su profesional)
   sgf.linea_base_entregable.consultor_id  ahora admite NULL: entregable aún sin profesional asignado
   sgf.linea_base_entregable.responsable   responsable o rol que indica el documento (guía para asignarlo)
   sgf.linea_base_entregable.descripcion   alcance del requerimiento
   sgf.linea_base_entregable.estado        CONCLUIDO (trabajado a la fecha), PENDIENTE (pendiente por completar) o
                                           NO_COMPLETADO (no se llegó a completar)
   sgf.linea_base_entregable.realizado     lo trabajado a la fecha
   sgf.linea_base_entregable.pendiente     lo que falta por completar
   Cada entregable de la línea base es un REQUERIMIENTO; las actividades del plan de cada profesional se vinculan a él
   (actividad.entregable_id) y sus subactividades y acciones cuelgan de esas actividades.
   UQ_lb_edt (EDT único en toda la base) → UX_lb_proyecto_edt (EDT único dentro de cada proyecto)
   sgf.documento: nuevo tipo LINEA_BASE (el documento de línea base del proyecto, en el almacén)
   sgf.proyecto.fecha_registro             fecha en que se registró el proyecto, independiente de su fecha de inicio
                                           (el inicio puede registrarse después); los existentes toman la de su alta

   Instalación: después de 22 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.linea_base_entregable', 'proyecto_id') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD proyecto_id INT NULL
        CONSTRAINT FK_lb_proyecto REFERENCES sgf.proyecto (proyecto_id);
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'responsable') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD responsable NVARCHAR(200) NULL;
GO

-- Requerimiento: alcance, estado, lo realizado y lo pendiente (los lee el asistente del documento de línea base)
IF COL_LENGTH('sgf.linea_base_entregable', 'descripcion') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD descripcion NVARCHAR(1000) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'estado') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD estado VARCHAR(15) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_lb_estado' AND parent_object_id = OBJECT_ID('sgf.linea_base_entregable'))
    ALTER TABLE sgf.linea_base_entregable ADD CONSTRAINT CK_lb_estado CHECK (estado IS NULL OR estado IN ('CONCLUIDO', 'PENDIENTE', 'NO_COMPLETADO'));
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'realizado') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD realizado NVARCHAR(1000) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'pendiente') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD pendiente NVARCHAR(1000) NULL;
GO

-- El entregable puede existir sin profesional (se asigna cuando el profesional se incorpora al proyecto)
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('sgf.linea_base_entregable') AND name = 'consultor_id' AND is_nullable = 0)
    ALTER TABLE sgf.linea_base_entregable ALTER COLUMN consultor_id INT NULL;
GO

-- Los entregables existentes (GF2026) toman el proyecto de su profesional
DECLARE @n INT;
BEGIN TRANSACTION;
    UPDATE lb SET lb.proyecto_id = c.proyecto_id, lb.modificado_por = N'db/23'
    FROM sgf.linea_base_entregable lb
    JOIN sgf.consultor c ON c.consultor_id = lb.consultor_id
    WHERE lb.proyecto_id IS NULL AND c.proyecto_id IS NOT NULL;
    SET @n = @@ROWCOUNT;
    IF @n > 0
        INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
        VALUES (N'db/23', 'linea_base_entregable', 'MODIFICAR', CONCAT('{"entregables_con_proyecto":', @n, '}'),
                N'Línea base por proyecto: cada entregable toma el proyecto de su profesional', 'SCRIPT');
COMMIT;
GO

-- EDT único dentro de cada proyecto (antes, en toda la base)
IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = 'UQ_lb_edt' AND parent_object_id = OBJECT_ID('sgf.linea_base_entregable'))
    ALTER TABLE sgf.linea_base_entregable DROP CONSTRAINT UQ_lb_edt;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_lb_proyecto_edt' AND object_id = OBJECT_ID('sgf.linea_base_entregable'))
    CREATE UNIQUE INDEX UX_lb_proyecto_edt ON sgf.linea_base_entregable (proyecto_id, edt);
GO

-- Fecha de registro del proyecto (independiente del inicio, que puede quedar para después)
IF COL_LENGTH('sgf.proyecto', 'fecha_registro') IS NULL
    ALTER TABLE sgf.proyecto ADD fecha_registro DATE NULL;
GO
DECLARE @r INT;
BEGIN TRANSACTION;
    -- los proyectos existentes: la fecha de su alta según el historial temporal (o la de inicio, o hoy)
    UPDATE p SET p.fecha_registro = COALESCE(
            (SELECT CAST(MIN(h.valido_desde) AS DATE) FROM sgf.proyecto_historial h WHERE h.proyecto_id = p.proyecto_id),
            CAST(p.valido_desde AS DATE), p.fecha_inicio, CAST(SYSDATETIME() AS DATE)),
        p.modificado_por = N'db/23'
    FROM sgf.proyecto p WHERE p.fecha_registro IS NULL;
    SET @r = @@ROWCOUNT;
    IF @r > 0
        INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
        VALUES (N'db/23', 'proyecto', 'MODIFICAR', CONCAT('{"proyectos_con_fecha_registro":', @r, '}'),
                N'Fecha de registro del proyecto: los existentes toman la fecha de su alta', 'SCRIPT');
COMMIT;
GO

-- Nuevo tipo de documento: LINEA_BASE
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_documento_tipo' AND parent_object_id = OBJECT_ID('sgf.documento') AND definition LIKE '%LINEA_BASE%')
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_documento_tipo' AND parent_object_id = OBJECT_ID('sgf.documento'))
        ALTER TABLE sgf.documento DROP CONSTRAINT CK_documento_tipo;
    ALTER TABLE sgf.documento ADD CONSTRAINT CK_documento_tipo CHECK (tipo IN (
        'TDR', 'ORDEN_SERVICIO', 'CONTRATO', 'NOTIFICACION', 'ENTREGABLE', 'CONFORMIDAD', 'OBSERVACION',
        'EVIDENCIA', 'PLAN_TRABAJO', 'ADENDA', 'INFORME_CIERRE', 'ORIGEN_PLAN', 'CARGA', 'OTRO', 'LINEA_BASE'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'linea_base_entregable' AND origen = 'SCRIPT' AND motivo = N'Línea base del proyecto continuo (23_linea_base_proyecto.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'linea_base_entregable', 'MODIFICAR', N'{"columnas":["proyecto_id","responsable"],"consultor_id":"NULL"}',
            N'Línea base del proyecto continuo (23_linea_base_proyecto.sql)', 'SCRIPT');
GO
