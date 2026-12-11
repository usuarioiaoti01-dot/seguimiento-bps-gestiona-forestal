/* =====================================================================
   24_linea_base_detalle.sql – Detalle de la línea base del proyecto continuo
   Idempotente: se puede ejecutar más de una vez.

   El documento de línea base (p. ej. el consolidado del desarrollo del Gestiona Forestal) tiene, por fila, una
   ACTIVIDAD de un REQUERIMIENTO de la matriz MC-SNIFFS, con su responsable, su estado de desarrollo, su estado de
   revisión y su porcentaje. Cada fila es un sgf.linea_base_entregable; el requerimiento agrupa varias filas.

   requerimiento_codigo   código de la matriz («1A», «17A y 18»…), puede repetirse entre filas
   requerimiento_nombre   nombre del requerimiento
   requerimiento_grupo    N° del documento (agrupa las filas del mismo requerimiento)
   tipo                   ANALISIS, DESARROLLO o AJUSTE (según la actividad)
   estado_desarrollo      «Estado desarrollo» tal como viene
   estado_revision        «Estado» tal como viene
   situacion_lb           CONCLUIDO, POR_CONFORMIDAD, OBSERVADO, EN_DESARROLLO, POR_INICIAR, BLOQUEADO o TRASLADADO
   avance_inferido        1 = el documento no trae porcentaje y se dedujo del estado
   hallazgos              JSON: lo que conviene aclarar de la fila (sin código, varios responsables…)

   Cotejo del plan con la línea base: toda actividad pendiente asignada al profesional debe tener una actividad en su
   plan o una EXCLUSIÓN justificada, que se guarda en sgf.control_cambio:
   control_cambio.entregable_id  actividad de la línea base a la que se refiere
   control_cambio.tipo           CAMBIO (acta de control de cambios) o EXCLUSION (no se planifica, con su motivo)

   Instalación: después de 23 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.linea_base_entregable', 'requerimiento_codigo') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD requerimiento_codigo NVARCHAR(40) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'requerimiento_nombre') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD requerimiento_nombre NVARCHAR(400) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'requerimiento_grupo') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD requerimiento_grupo INT NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'tipo') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD tipo VARCHAR(10) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_lb_tipo' AND parent_object_id = OBJECT_ID('sgf.linea_base_entregable'))
    ALTER TABLE sgf.linea_base_entregable ADD CONSTRAINT CK_lb_tipo CHECK (tipo IS NULL OR tipo IN ('ANALISIS', 'DESARROLLO', 'AJUSTE'));
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'estado_desarrollo') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD estado_desarrollo NVARCHAR(100) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'estado_revision') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD estado_revision NVARCHAR(200) NULL;
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'situacion_lb') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD situacion_lb VARCHAR(16) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_lb_situacion' AND parent_object_id = OBJECT_ID('sgf.linea_base_entregable'))
    ALTER TABLE sgf.linea_base_entregable ADD CONSTRAINT CK_lb_situacion CHECK (situacion_lb IS NULL OR situacion_lb IN
        ('CONCLUIDO', 'POR_CONFORMIDAD', 'OBSERVADO', 'EN_DESARROLLO', 'POR_INICIAR', 'BLOQUEADO', 'TRASLADADO'));
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'avance_inferido') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD avance_inferido BIT NOT NULL CONSTRAINT DF_lb_avance_inferido DEFAULT (0);
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'hallazgos') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD hallazgos NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH('sgf.control_cambio', 'entregable_id') IS NULL
    ALTER TABLE sgf.control_cambio ADD entregable_id INT NULL
        CONSTRAINT FK_cc_entregable REFERENCES sgf.linea_base_entregable (entregable_id);
GO
IF COL_LENGTH('sgf.control_cambio', 'tipo') IS NULL
    ALTER TABLE sgf.control_cambio ADD tipo VARCHAR(10) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_cc_tipo' AND parent_object_id = OBJECT_ID('sgf.control_cambio'))
    ALTER TABLE sgf.control_cambio ADD CONSTRAINT CK_cc_tipo CHECK (tipo IS NULL OR tipo IN ('CAMBIO', 'EXCLUSION'));
GO

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'linea_base_entregable' AND origen = 'SCRIPT' AND motivo = N'Detalle de la línea base (24_linea_base_detalle.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'linea_base_entregable', 'MODIFICAR',
            N'{"columnas":["requerimiento_codigo","requerimiento_nombre","requerimiento_grupo","tipo","estado_desarrollo","estado_revision","situacion_lb","avance_inferido","hallazgos"],"control_cambio":["entregable_id","tipo"]}',
            N'Detalle de la línea base (24_linea_base_detalle.sql)', 'SCRIPT');
GO
