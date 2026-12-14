/* =====================================================================
   26_linea_base_registro.sql – Líneas base registradas por el Director OTI, independientes de los proyectos
   Idempotente: se puede ejecutar más de una vez.

   Decisión del usuario del 14/12/2026:
   1. La línea base la registra SOLO el Director OTI.
   2. Registrarla no crea un proyecto: queda analizada y guardada para usarla después, cuando el Director registre uno
      o más proyectos con toda su información o con parte de ella (un asistente de IA propone lo útil para cada uno).
   3. Al registrarla se indica a qué año corresponde cada requerimiento (el año en curso o años futuros), para
      planificar a futuro sin obligar a crear un proyecto.

   sgf.linea_base                          cabecera: código LB-AAAA-NNN (lo asigna la aplicación), nombre, descripción,
                                           año de referencia, fecha de corte, documento de origen y cómo se leyó
   sgf.linea_base_entregable.linea_base_id línea base registrada a la que pertenece la actividad
   sgf.linea_base_entregable.anio          año al que corresponde (programación: el año en curso o uno futuro)
   sgf.linea_base_entregable.origen_entregable_id
                                           en las actividades de la línea base de un PROYECTO: la actividad de la línea
                                           base registrada de la que se tomó (el proyecto trabaja sobre su copia; la
                                           registrada se conserva tal como se registró)

   Una actividad de la línea base registrada tiene linea_base_id y proyecto_id NULL; la de un proyecto tiene
   proyecto_id (y, si se tomó de una registrada, linea_base_id y origen_entregable_id).
   UX_lb_proyecto_edt pasa a ser filtrado (solo filas con proyecto) y se agrega UX_lb_registro_edt: el EDT es único
   dentro de cada proyecto y dentro de cada línea base registrada.

   Permisos: sgf_app ya cubre el esquema completo (03_seguridad.sql).
   Instalación: después de 25 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID('sgf.linea_base', 'U') IS NULL
BEGIN
    CREATE TABLE sgf.linea_base (
        linea_base_id    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_linea_base_registro PRIMARY KEY,
        codigo           VARCHAR(20)    NOT NULL CONSTRAINT UQ_linea_base_registro_codigo UNIQUE,
        nombre           NVARCHAR(300)  NOT NULL,
        descripcion      NVARCHAR(1000) NULL,
        anio_referencia  SMALLINT       NULL CONSTRAINT CK_linea_base_anio CHECK (anio_referencia IS NULL OR anio_referencia BETWEEN 2000 AND 2100),
        fecha_corte      DATE           NULL,
        fuente           NVARCHAR(200)  NULL,      -- nombre del documento de origen
        formato          VARCHAR(15)    NULL CONSTRAINT CK_linea_base_formato CHECK (formato IS NULL OR formato IN ('CONSOLIDADO', 'TABLA', 'IA', 'TEXTO')),
        observacion      NVARCHAR(1000) NULL,
        activo           BIT            NOT NULL CONSTRAINT DF_linea_base_activo DEFAULT (1),
        revision         INT            NOT NULL CONSTRAINT DF_linea_base_rev DEFAULT (1),
        modificado_por   NVARCHAR(150)  NULL,
        valido_desde     DATETIME2(3) GENERATED ALWAYS AS ROW START HIDDEN NOT NULL,
        valido_hasta     DATETIME2(3) GENERATED ALWAYS AS ROW END   HIDDEN NOT NULL,
        PERIOD FOR SYSTEM_TIME (valido_desde, valido_hasta)
    ) WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = sgf.linea_base_historial));
END
GO

IF COL_LENGTH('sgf.linea_base_entregable', 'linea_base_id') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD linea_base_id INT NULL
        CONSTRAINT FK_lb_linea_base REFERENCES sgf.linea_base (linea_base_id);
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'anio') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD anio SMALLINT NULL
        CONSTRAINT CK_lb_anio CHECK (anio IS NULL OR anio BETWEEN 2000 AND 2100);
GO
IF COL_LENGTH('sgf.linea_base_entregable', 'origen_entregable_id') IS NULL
    ALTER TABLE sgf.linea_base_entregable ADD origen_entregable_id INT NULL
        CONSTRAINT FK_lb_origen REFERENCES sgf.linea_base_entregable (entregable_id);
GO

-- EDT único dentro de cada proyecto (solo filas con proyecto) y dentro de cada línea base registrada (filas sin proyecto)
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_lb_proyecto_edt' AND object_id = OBJECT_ID('sgf.linea_base_entregable') AND has_filter = 0)
    DROP INDEX UX_lb_proyecto_edt ON sgf.linea_base_entregable;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_lb_proyecto_edt' AND object_id = OBJECT_ID('sgf.linea_base_entregable'))
    CREATE UNIQUE INDEX UX_lb_proyecto_edt ON sgf.linea_base_entregable (proyecto_id, edt) WHERE proyecto_id IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_lb_registro_edt' AND object_id = OBJECT_ID('sgf.linea_base_entregable'))
    CREATE UNIQUE INDEX UX_lb_registro_edt ON sgf.linea_base_entregable (linea_base_id, edt) WHERE proyecto_id IS NULL AND linea_base_id IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_lb_origen' AND object_id = OBJECT_ID('sgf.linea_base_entregable'))
    CREATE INDEX IX_lb_origen ON sgf.linea_base_entregable (origen_entregable_id) WHERE origen_entregable_id IS NOT NULL;
GO

-- Documento de la línea base registrada en el almacén (entidad 'linea_base'): el tipo LINEA_BASE ya existe (db/23)

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'linea_base' AND origen = 'SCRIPT' AND motivo = N'Líneas base registradas por el Director OTI (26_linea_base_registro.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'linea_base', 'CREAR', N'{"tabla":"sgf.linea_base","columnas":["linea_base_id","anio","origen_entregable_id"]}',
            N'Líneas base registradas por el Director OTI (26_linea_base_registro.sql)', 'SCRIPT');
GO

PRINT 'db/26: líneas base registradas listas.';
GO
