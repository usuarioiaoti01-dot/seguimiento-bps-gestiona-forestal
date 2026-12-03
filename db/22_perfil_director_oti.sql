/* =====================================================================
   22_perfil_director_oti.sql – Cuarto perfil: Director OTI
   Idempotente: se puede ejecutar más de una vez.

   El Director OTI tiene las mismas prerrogativas y permisos que el Administrador y usa la misma cuenta
   (el mismo correo): la cuenta de un Administrador puede tener además el perfil Director OTI y, al
   ingresar, la persona elige con cuál de los dos accede (se puede cambiar desde el menú de la cuenta).

   sgf.usuario.director_oti = 1  → la cuenta (de perfil ADMIN) también ingresa como Director OTI.
   El administrador principal (ADMIN_CORREO del .env) tiene siempre ambos perfiles: lo resuelve la
   aplicación, por eso este script no marca ninguna cuenta.
   Instalación: después de 21 y antes de 05_verificacion.sql.
   ===================================================================== */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF COL_LENGTH('sgf.usuario', 'director_oti') IS NULL
    ALTER TABLE sgf.usuario ADD director_oti BIT NOT NULL CONSTRAINT DF_usuario_director_oti DEFAULT (0);
GO

-- Solo la cuenta de un Administrador puede tener también el perfil Director OTI
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_usuario_director_oti' AND parent_object_id = OBJECT_ID('sgf.usuario'))
    ALTER TABLE sgf.usuario ADD CONSTRAINT CK_usuario_director_oti CHECK (director_oti = 0 OR rol = 'ADMIN');
GO

IF NOT EXISTS (SELECT 1 FROM sgf.bitacora WHERE entidad = 'usuario' AND origen = 'SCRIPT' AND motivo = N'Perfil Director OTI (22_perfil_director_oti.sql)')
    INSERT INTO sgf.bitacora (usuario, entidad, accion, cambios_json, motivo, origen)
    VALUES (N'sistema', 'usuario', 'MODIFICAR', N'{"columna":"director_oti"}', N'Perfil Director OTI (22_perfil_director_oti.sql)', 'SCRIPT');
GO
