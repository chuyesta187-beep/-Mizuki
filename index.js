import { 
    Client, 
    GatewayIntentBits, 
    Collection, 
    REST, 
    Routes, 
    SlashCommandBuilder, 
    EmbedBuilder, 
    ActionRowBuilder, 
    ButtonBuilder, 
    ButtonStyle,
    PermissionFlagsBits,
    ChannelType
} from 'discord.js';
import express from 'express';
import { QuickDB } from 'quick.db';
import dotenv from 'dotenv';

dotenv.config();

// ==========================================
// 🔒 SEGURIDAD: CONTROL DE ERRORES CATASTRÓFICOS (Anti-Crash)
// ==========================================
process.on('unhandledRejection', (reason) => console.error('🛡️ [Anti-Crash] Rechazo no manejado:', reason));
process.on('uncaughtException', (error) => console.error('🛡️ [Anti-Crash] Excepción no capturada:', error));

const { TOKEN, CLIENT_ID, API_SECRET, PORT } = process.env;
if (!TOKEN || !CLIENT_ID || !API_SECRET) {
    console.error('❌ Error: Faltan variables esenciales en el archivo .env');
    process.exit(1);
}

const db = new QuickDB();
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers
    ]
});

const invitesCache = new Map();
const cooldowns = new Collection();

// ==========================================
// 🌍 SISTEMA DE IDIOMAS (I18n NATIVO)
// ==========================================
const locales = {
    es: {
        NO_PERMS: '❌ No tienes permisos (`Gestionar Servidor`) para realizar esto.',
        INVALID_COLOR: '❌ Formato Hexadecimal inválido (Ej: #5865F2).',
        INVALID_URL: '❌ La URL introducida no es válida o carece de protocolo HTTP/HTTPS.',
        CONFIG_SAVED: '✅ Configuración guardada y sincronizada con éxito.',
        PARTNER_ADDED: '🤝 Partner registrado para {user}. Tipo: `{type}`.',
        PARTNER_REMOVED: '🗑️ Partner eliminado del registro histórico.',
        NOT_FOUND: '❌ No se encontró ningún registro coincidente.',
        COOLDOWN: '⏳ Cooldown activo. Espera {time} segundos.',
        REQ_SENT: '📩 Solicitud enviada al canal de revisión de la administración.',
        LANG_CHANGED: '🌍 Idioma cambiado correctamente a Español.',
        BACKUP_CREATED: '💾 Copia de seguridad generada con éxito. ID: `{id}`',
        BACKUP_RESTORED: '🔄 Sistema restaurado con el Backup ID: `{id}`'
    },
    en: {
        NO_PERMS: '❌ You lack required permissions (`Manage Server`) to do this.',
        INVALID_COLOR: '❌ Invalid Hexadecimal format (e.g., #5865F2).',
        INVALID_URL: '❌ The URL introduced is invalid or lacks HTTP/HTTPS protocol.',
        CONFIG_SAVED: '✅ Configuration successfully saved and synced.',
        PARTNER_ADDED: '🤝 Partner registered for {user}. Type: `{type}`.',
        PARTNER_REMOVED: '🗑️ Partner removed from historical records.',
        NOT_FOUND: '❌ No matching record was found.',
        COOLDOWN: '⏳ Cooldown active. Please wait {time} seconds.',
        REQ_SENT: '📩 Request forwarded to the administration review channel.',
        LANG_CHANGED: '🌍 Language successfully changed to English.',
        BACKUP_CREATED: '💾 Backup successfully generated. ID: `{id}`',
        BACKUP_RESTORED: '🔄 System restored using Backup ID: `{id}`'
    }
};

async function t(guildId, key, vars = {}) {
    const lang = await db.get(`lang_${guildId}`) || 'es';
    let text = locales[lang]?.[key] || locales['es'][key] || key;
    for (const [vKey, vVal] of Object.entries(vars)) {
        text = text.replace(new RegExp(`{${vKey}}`, 'g'), vVal);
    }
    return text;
}

// ==========================================
// 🛡️ VALIDACIONES, AUDITORÍA Y VARIABLES
// ==========================================
async function sendAuditLog(guild, title, description, color = '#3498db') {
    const config = await db.get(`config_${guild.id}`) || {};
    if (!config.logChannel) return;
    const channel = guild.channels.cache.get(config.logChannel);
    if (channel && channel.type === ChannelType.GuildText) {
        const embed = new EmbedBuilder().setTitle(`🛡️ Auditoría: ${title}`).setDescription(description).setColor(color).setTimestamp();
        channel.send({ embeds: [embed] }).catch(() => {});
    }
}

const isValidHex = (color) => /^#[0-9A-F]{6}$/i.test(color);
const isValidUrl = (url) => { try { const p = new URL(url); return ['http:', 'https:'].includes(p.protocol); } catch { return false; } };

function parseVariables(text, user, guild, invites = 0) {
    if (!text) return '';
    return text.replace(/{user}/g, `<@${user.id}>`).replace(/{username}/g, user.username).replace(/{guild}/g, guild.name).replace(/{membercount}/g, guild.memberCount.toString()).replace(/{invites}/g, invites.toString());
}

async function addHistory(guildId, action, targetId, details = '') {
    const log = { action, targetId, details, timestamp: new Date().toISOString() };
    await db.push(`history_${guildId}`, log);
}

// ==========================================
// 📈 TRACKING DE INVITACIONES AUTOMÁTICO
// ==========================================
client.once('ready', async () => {
    console.log(`🤖 AllySync Pro activo como ${client.user.tag}`);
    for (const [guildId, guild] of client.guilds.cache) {
        try {
            const invites = await guild.invites.fetch();
            invitesCache.set(guildId, new Map(invites.map(i => [i.code, i.uses])));
        } catch {}
    }
    
    // Desplegar comandos Slash de forma interna y directa con los builders corregidos
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    try {
        await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commandsData });
        console.log('🚀 Comandos Slash globales cargados sin errores de validación.');
    } catch (e) { console.error(e); }
});

client.on('inviteCreate', (i) => { if(i.guild) (invitesCache.get(i.guild.id) || new Map()).set(i.code, i.uses); });
client.on('inviteDelete', (i) => { if(i.guild && invitesCache.has(i.guild.id)) invitesCache.get(i.guild.id).delete(i.code); });

client.on('guildMemberAdd', async (member) => {
    const { guild } = member;
    try {
        const oldInvites = invitesCache.get(guild.id);
        const newInvites = await guild.invites.fetch();
        invitesCache.set(guild.id, new Map(newInvites.map(i => [i.code, i.uses])));
        if (!oldInvites) return;

        const used = newInvites.find(i => i.uses > (oldInvites.get(i.code) || 0));
        if (used && used.inviter) {
            await db.set(`inviter_${guild.id}_${member.id}`, used.inviter.id);
            await db.add(`stats_invites_${guild.id}_${used.inviter.id}`, 1);
            await addHistory(guild.id, 'TRACK_INVITE', member.id, `Invitado por ${used.inviter.id} usando el código ${used.code}`);
            await sendAuditLog(guild, 'Invitación Detectada', `El usuario ${member} entró con código \`${used.code}\` de <@${used.inviter.id}>. Usos: \`${used.uses}\`.`, '#27ae60');
        }
    } catch {}
});

// ==========================================
// 📜 CONSTRUCCIÓN DE COMANDOS SLASH (CORREGIDOS)
// ==========================================
const commandsData = [
    new SlashCommandBuilder()
        .setName('help')
        .setDescription('Panel de ayuda corporativo'),
        
    new SlashCommandBuilder()
        .setName('lang')
        .setDescription('Cambia el idioma del bot / Changes bot language')
        .addStringOption(o => o.setName('lang').setDescription('Selecciona el idioma / Select language').setRequired(true).addChoices({name:'Español',value:'es'},{name:'English',value:'en'})),
        
    new SlashCommandBuilder()
        .setName('set')
        .setDescription('Configurar los canales principales del sistema')
        .addStringOption(o => o.setName('tipo').setDescription('Tipo de canal a configurar').setRequired(true).addChoices({name:'Alianzas',value:'allianceChannel'},{name:'Afiliaciones',value:'affiliationChannel'},{name:'Logs',value:'logChannel'}))
        .addChannelOption(o => o.setName('canal').setDescription('Canal de texto que se configurará').setRequired(true)),
        
    new SlashCommandBuilder()
        .setName('replymessage')
        .setDescription('Configurar la respuesta automatizada al aceptar un partner')
        .addStringOption(o => o.setName('texto').setDescription('Mensaje de respuesta (admite variables de entorno)').setRequired(true)),
        
    new SlashCommandBuilder()
        .setName('request')
        .setDescription('Enviar propuesta de alianza o afiliación')
        .addStringOption(o => o.setName('texto').setDescription('Descripción o invitación de tu comunidad').setRequired(true)),
        
    new SlashCommandBuilder()
        .setName('embed')
        .setDescription('Editor y diseñador de Embeds para las alianzas')
        .addStringOption(o => o.setName('title').setDescription('Título principal del embed').setRequired(true))
        .addStringOption(o => o.setName('description').setDescription('Descripción del contenido').setRequired(true))
        .addStringOption(o => o.setName('color').setDescription('Color en formato hexadecimal (Ej: #5865F2)').setRequired(false))
        .addStringOption(o => o.setName('image').setDescription('URL de la imagen de portada').setRequired(false))
        .addStringOption(o => o.setName('thumbnail').setDescription('URL de la imagen miniatura lateral').setRequired(false))
        .addStringOption(o => o.setName('url').setDescription('URL de redirección al pulsar el título').setRequired(false)),
        
    new SlashCommandBuilder()
        .setName('partner')
        .setDescription('Gestión global del sistema de partners')
        .addSubcommand(s => s.setName('add').setDescription('Registrar manualmente un nuevo partner')
            .addUserOption(o => o.setName('user').setDescription('Usuario representante del partner').setRequired(true))
            .addStringOption(o => o.setName('tipo').setDescription('Relación de afiliación o alianza corporativa').setRequired(true).addChoices({name:'Alianza',value:'alliance'},{name:'Afiliación',value:'affiliation'})))
        .addSubcommand(s => s.setName('remove').setDescription('Eliminar un partner del historial')
            .addUserOption(o => o.setName('user').setDescription('Usuario representante a remover').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('Listar todos los partners vigentes'))
        .addSubcommand(s => s.setName('ranking').setDescription('Ranking basado en el tracking de invitaciones')),
        
    new SlashCommandBuilder()
        .setName('backup')
        .setDescription('Gestión y copias de seguridad del bot')
        .addSubcommand(s => s.setName('create').setDescription('Crear un punto de restauración actual'))
        .addSubcommand(s => s.setName('restore').setDescription('Restaurar configuraciones pasadas')
            .addStringOption(o => o.setName('id').setDescription('ID único de la copia de seguridad').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('Listar todas las copias disponibles'))
].map(c => c.toJSON());

// ==========================================
// 🕹️ MANEJADOR DE INTERACCIONES (COMANDOS Y BOTONES)
// ==========================================
client.on('interactionCreate', async (interaction) => {
    const { guild, user, member } = interaction;
    if (!guild) return;

    if (interaction.isChatInputCommand()) {
        const cmd = interaction.commandName;
        const sub = interaction.options.getSubcommand(false);

        // Validación global estricta de permisos administrativos
        if (['lang', 'set', 'replymessage', 'backup', 'embed'].includes(cmd) || (cmd === 'partner' && sub !== 'list' && sub !== 'ranking')) {
            if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: await t(guild.id, 'NO_PERMS'), ephemeral: true });
        }

        if (cmd === 'help') {
            return interaction.reply({ embeds: [new EmbedBuilder().setTitle('🤖 AllySync Pro - Help').setColor('#5865F2').setDescription('Comandos disponibles:\n`/help`, `/lang`, `/set`, `/replymessage`, `/request`, `/embed`, `/partner [add|remove|list|ranking]`, `/backup [create|restore|list]`')] });
        }
        if (cmd === 'lang') {
            await db.set(`lang_${guild.id}`, interaction.options.getString('lang'));
            return interaction.reply({ content: await t(guild.id, 'LANG_CHANGED') });
        }
        if (cmd === 'set') {
            await db.set(`config_${guild.id}.${interaction.options.getString('tipo')}`, interaction.options.getChannel('canal').id);
            return interaction.reply({ content: await t(guild.id, 'CONFIG_SAVED') });
        }
        if (cmd === 'replymessage') {
            await db.set(`config_${guild.id}.replyMessage`, interaction.options.getString('texto'));
            return interaction.reply({ content: await t(guild.id, 'CONFIG_SAVED') });
        }
        if (cmd === 'request') {
            const cd = 60 * 1000;
            const last = cooldowns.get(`${guild.id}_${user.id}`);
            if (last && (Date.now() - last < cd)) return interaction.reply({ content: await t(guild.id, 'COOLDOWN', { time: Math.ceil((cd - (Date.now() - last)) / 1000) }), ephemeral: true });
            
            const conf = await db.get(`config_${guild.id}`) || {};
            const ch = guild.channels.cache.get(conf.allianceChannel);
            if (!ch) return interaction.reply({ content: '❌ Canal de alianzas no configurado.', ephemeral: true });

            cooldowns.set(`${guild.id}_${user.id}`, Date.now());
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`acc_${user.id}`).setLabel('Aceptar').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`den_${user.id}`).setLabel('Rechazar').setStyle(ButtonStyle.Danger));
            await ch.send({ embeds: [new EmbedBuilder().setTitle('📩 Solicitud Recibida').setDescription(interaction.options.getString('texto')).addFields({ name: 'Remitente', value: `${user} (${user.id})` }).setColor('#f1c40f')], components: [row] });
            return interaction.reply({ content: await t(guild.id, 'REQ_SENT'), ephemeral: true });
        }
        if (cmd === 'embed') {
            const title = interaction.options.getString('title'), desc = interaction.options.getString('description'), color = interaction.options.getString('color') || '#5865F2', img = interaction.options.getString('image'), thumb = interaction.options.getString('thumbnail'), url = interaction.options.getString('url');
            if (color && !isValidHex(color)) return interaction.reply({ content: await t(guild.id, 'INVALID_COLOR'), ephemeral: true });
            if (img && !isValidUrl(img)) return interaction.reply({ content: await t(guild.id, 'INVALID_URL'), ephemeral: true });
            if (thumb && !isValidUrl(thumb)) return interaction.reply({ content: await t(guild.id, 'INVALID_URL'), ephemeral: true });
            if (url && !isValidUrl(url)) return interaction.reply({ content: await t(guild.id, 'INVALID_URL'), ephemeral: true });

            const data = { title, desc, color, img, thumb, url };
            await db.set(`embed_${guild.id}`, data);
            const p = new EmbedBuilder().setTitle(title).setDescription(desc).setColor(color);
            if(img) p.setImage(img); if(thumb) p.setThumbnail(thumb); if(url) p.setURL(url);
            return interaction.reply({ content: '🎨 **Vista previa guardada:**', embeds: [p] });
        }
        if (cmd === 'partner') {
            if (sub === 'add') {
                const tu = interaction.options.getUser('user'), tp = interaction.options.getString('tipo');
                await db.push(`partners_${guild.id}`, { userId: tu.id, type: tp, date: new Date().toISOString() });
                await db.add(`stats_count_${guild.id}.${tp}`, 1);
                await addHistory(guild.id, 'ADD_PARTNER', tu.id, `Registrado como ${tp}`);
                await sendAuditLog(guild, 'Partner Agregado', `Staff: ${user} | Registrado: ${tu} [${tp}]`, '#2ecc71');
                return interaction.reply({ content: await t(guild.id, 'PARTNER_ADDED', { user: tu.username, type: tp }) });
            }
            if (sub === 'remove') {
                const tu = interaction.options.getUser('user');
                let list = await db.get(`partners_${guild.id}`) || [];
                const fil = list.filter(p => p.userId !== tu.id);
                if (list.length === fil.length) return interaction.reply({ content: await t(guild.id, 'NOT_FOUND'), ephemeral: true });
                await db.set(`partners_${guild.id}`, fil);
                await addHistory(guild.id, 'REMOVE_PARTNER', tu.id, 'Removido por staff');
                await sendAuditLog(guild, 'Partner Eliminado', `Staff: ${user} | Removido: ${tu}`, '#e74c3c');
                return interaction.reply({ content: await t(guild.id, 'PARTNER_REMOVED') });
            }
            if (sub === 'list') {
                const list = await db.get(`partners_${guild.id}`) || [];
                if (!list.length) return interaction.reply({ content: '📂 Sin registros.' });
                return interaction.reply({ embeds: [new EmbedBuilder().setTitle('🤝 Partners').setColor('#34495e').setDescription(list.map((p, i) => `**${i+1}.** <@${p.userId}> | \`${p.type}\``).join('\n'))] });
            }
            if (sub === 'ranking') {
                const list = await db.get(`partners_${guild.id}`) || [], parsed = [];
                for (const p of list) { parsed.push({ id: p.userId, count: await db.get(`stats_invites_${guild.id}_${p.userId}`) || 0 }); }
                parsed.sort((a, b) => b.count - a.count);
                const top = parsed.slice(0, 10).map((p, i) => `**#${i+1}** <@${p.id}> | Usos: \`${p.count}\``).join('\n') || 'Sin datos.';
                return interaction.reply({ embeds: [new EmbedBuilder().setTitle('📊 Ranking de Partners').setColor('#9b59b6').setDescription(top)] });
            }
        }
        if (cmd === 'backup') {
            if (sub === 'create') {
                const id = `BK-${Math.random().toString(36).substr(2, 5).toUpperCase()}`;
                const b = { config: await db.get(`config_${guild.id}`) || {}, embed: await db.get(`embed_${guild.id}`) || {}, partners: await db.get(`partners_${guild.id}`) || [], date: new Date().toISOString() };
                await db.set(`backups_${guild.id}.${id}`, b);
                return interaction.reply({ content: await t(guild.id, 'BACKUP_CREATED', { id }) });
            }
            if (sub === 'restore') {
                const id = interaction.options.getString('id'), b = await db.get(`backups_${guild.id}.${id}`);
                if (!b) return interaction.reply({ content: await t(guild.id, 'NOT_FOUND'), ephemeral: true });
                await db.set(`config_${guild.id}`, b.config); await db.set(`embed_${guild.id}`, b.embed); await db.set(`partners_${guild.id}`, b.partners);
                return interaction.reply({ content: await t(guild.id, 'BACKUP_RESTORED', { id }) });
            }
            if (sub === 'list') {
                const list = await db.get(`backups_${guild.id}`) || {};
                const keys = Object.keys(list);
                if (!keys.length) return interaction.reply({ content: '💾 No hay backups creados.' });
                return interaction.reply({ content: `📂 **Copias de seguridad:**\n${keys.map(k => `• \`${k}\` - ${new Date(list[k].date).toLocaleDateString()}`).join('\n')}` });
            }
        }
    }

    if (interaction.isButton()) {
        if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return;
        const [act, targetId] = interaction.customId.split('_');
        if (act !== 'acc' && act !== 'den') return;
        await interaction.deferUpdate();

        if (act === 'acc') {
            await db.push(`partners_${guild.id}`, { userId: targetId, type: 'alliance', date: new Date().toISOString() });
            await db.add(`stats_count_${guild.id}.alliance`, 1);
            await addHistory(guild.id, 'ACCEPT_REQUEST', targetId, `Aceptado por ${user.id}`);
            const target = await client.users.fetch(targetId).catch(() => null);
            if (target) {
                const conf = await db.get(`config_${guild.id}`) || {};
                const template = conf.replyMessage || "🤝 Tu alianza en {guild} fue aceptada.";
                await target.send({ content: parseVariables(template, target, guild) }).catch(() => {});
            }
            await interaction.editReply({ content: `✅ Solicitud aprobada por ${user}.`, components: [] });
            await sendAuditLog(guild, 'Solicitud Aceptada', `Aceptado: <@${targetId}> | Por: ${user}`, '#2ecc71');
        } else {
            await addHistory(guild.id, 'DENY_REQUEST', targetId, `Rechazado por ${user.id}`);
            await interaction.editReply({ content: `❌ Solicitud denegada por ${user}.`, components: [] });
            await sendAuditLog(guild, 'Solicitud导Rechazada', `Rechazado: <@${targetId}> | Por: ${user}`, '#e74c3c');
        }
    }
});

// ==========================================
// 📡 API REST COMPLETA Y PROTEGIDA
// ==========================================
const app = express();
app.use(express.json());

const checkSecret = (req, res, next) => {
    const auth = req.headers['authorization'];
    if (!auth || auth !== `Bearer ${API_SECRET}`) return res.status(401).json({ error: '🔒 Acceso denegado' });
    next();
};

app.get('/health', (req, res) => res.json({ status: 'OK', uptime: process.uptime(), ping: client.ws.ping }));

app.get('/api/guild/:id/stats', checkSecret, async (req, res) => res.json(await db.get(`stats_count_${req.params.id}`) || { alliance: 0, affiliation: 0 }));
app.get('/api/guild/:id/config', checkSecret, async (req, res) => res.json(await db.get(`config_${req.params.id}`) || {}));

app.post('/api/guild/:id/config', checkSecret, async (req, res) => {
    const { allianceChannel, affiliationChannel, logChannel, replyMessage } = req.body;
    const k = `config_${req.params.id}`;
    if (allianceChannel) await db.set(`${k}.allianceChannel`, allianceChannel);
    if (affiliationChannel) await db.set(`${k}.affiliationChannel`, affiliationChannel);
    if (logChannel) await db.set(`${k}.logChannel`, logChannel);
    if (replyMessage) await db.set(`${k}.replyMessage`, replyMessage);
    res.json({ status: 'success' });
});

app.get('/api/guild/:id/embed', checkSecret, async (req, res) => res.json(await db.get(`embed_${req.params.id}`) || {}));
app.post('/api/guild/:id/embed', checkSecret, async (req, res) => {
    const { title, description, color, image, thumbnail, url } = req.body;
    await db.set(`embed_${req.params.id}`, { title, description, color, img: image, thumb: thumbnail, url });
    res.json({ status: 'success' });
});

app.get('/api/guild/:id/partners', checkSecret, async (req, res) => res.json(await db.get(`partners_${req.params.id}`) || []));
app.get('/api/guild/:id/history', checkSecret, async (req, res) => res.json(await db.get(`history_${req.params.id}`) || []));
app.get('/api/guild/:id/backups', checkSecret, async (req, res) => res.json(await db.get(`backups_${req.params.id}`) || {}));

app.listen(PORT || 3000, () => console.log(`📡 API Express activa.`));
client.login(TOKEN);
