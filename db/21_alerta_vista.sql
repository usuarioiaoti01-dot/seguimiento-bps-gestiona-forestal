/* =====================================================================
   21_alerta_vista.sql – Alertas que cada usuario marcó como vistas para quitarlas de su lista
   Idempotente: se puede ejecutar más de una vez.

   Las alertas las calcula el motor en cada consulta (no se guardan). Esta tabla recuerda, por usuario y profesional,
   las que el usuario ya revisó y eliminó de su ventana «Alertas del profesional»:
     clave   código de la alerta + profesional + título sin las cifras que cambian a diario («hace 69 días»,
             fechas): la misma alerta sigue oculta aunque pasen los días; si cambia de naturaleza (otro código u
             otro entregable) vuelve a aparecer.
   No se borra nada: «restaurar» la pone en activo = 0.
   Instalación: después de 20 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID('sgf.alerta_vista', 'U') IS NULL
BEGIN
    CREATE TABLE sgf.alerta_vista (
        alerta_vista_id  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_alerta_vista PRIMARY KEY,
        usuario          NVARCHAR(150)  NOT NULL,
        consultor_id     INT            NOT NULL CONSTRAINT FK_alerta_vista_consultor REFERENCES sgf.consultor (consultor_id),
        clave            NVARCHAR(400)  NOT NULL,
        codigo           VARCHAR(40)    NULL,
        vista_en         DATETIME2(0)   NOT NULL CONSTRAINT DF_alerta_vista_en DEFAULT (SYSDATETIME()),
        activo           BIT            NOT NULL CONSTRAINT DF_alerta_vista_activo DEFAULT (1),
        modificado_por   NVARCHAR(150)  NULL
    );
    CREATE INDEX IX_alerta_vista_usuario ON sgf.alerta_vista (usuario, consultor_id) WHERE activo = 1;
END
GO

PRINT 'db/21: alerta_vista lista.';
GO
