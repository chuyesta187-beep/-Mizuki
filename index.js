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
// 🔒 CONTROL DE ERRORES CATASTRÓFICOS (Anti-Crash)
// ==========================================
process.on('unhandledRejection', (reason) => console.error('🛡️ [Anti-Crash] Rechazo:', reason));
process.on('uncaughtException', (error) => console.error('🛡️ [Anti-Crash] Excepción:', error));

const { TOKEN, CLIENT_ID, API_SECRET, PORT } = process.env;
if (!TOKEN || !CLIENT_ID || !API_SECRET) {
    console.error('❌ Faltan variables esenciales en el archivo .env');
    process.exit(1);
}

const db = new QuickDB();
const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildInvites, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers]
});

const invitesCache = new Map();
const cooldowns = new Collection();

// ==========================================
// 🌍 MOTOR DE TRADUCCIÓN Y REEMPLAZO DE VARIABLES (ESTILO LUMINOUS NOVA)
// ==========================================
const locales = {
    es: {
        NO_PERMS: '❌ No cuentas con los permisos administrativos requeridos (`Gestionar Servidor`).',
        CONFIG_SAVED: '✅ Parámetro configurado e indexado correctamente en la base de datos.',
        NOT_FOUND: '❌ No se ha localizado ningún registro con los datos provistos.',
        REQ_SENT: '📩 Tu propuesta ha sido enviada al canal de revisión de la administración.',
        COOLDOWN: '⏳ Sistema activo. Espera `{time}` segundos.',
        LANG_CHANGED: '🌍 Idioma cambiado a Español.'
    },
    en: {
        NO_PERMS: '❌ You lack required management permissions (`Manage Server`).',
        CONFIG_SAVED: '✅ Parameter successfully configured and indexed.',
        NOT_FOUND: '❌ No matching record was located.',
        REQ_SENT: '📩 Your request has been forwarded to the administration channel.',
        COOLDOWN: '⏳ Protection active. Please wait `{time}` seconds.',
        LANG_CHANGED: '🌍 Language changed to English.'
    }
};

async function t(guildId, key, vars = {}) {
    const lang = await db.get(`lang_${guildId}`) || 'es';
    let text = locales[lang]?.[key] || locales['es'][key] || key;
    for (const [vKey, vVal] of Object.entries(vars)) text = text.replace(new RegExp(`{${vKey}}`, 'g'), vVal);
    return text;
}

// Renderizador dinámico de strings con soporte completo para las variables Luminous Nova de tus capturas
function parseNovaVariables(text, user, guild, partnerObj = {}, extra = {}) {
    if (!text) return '';
    const now = new Date();
    return text
        .replace(/{user}/g, `<@${user.id}>`)
        .replace(/{username}/g, user.username)
        .replace(/{guild}/g, guild.name)
        .replace(/{membercount}/g, guild.memberCount.toString())
        .replace(/{invites}/g, (extra.invites || 0).toString())
        .replace(/{partner}/g, partnerObj.id ? `<@${partnerObj.id}>` : (extra.partnerName || 'N/A'))
        .replace(/{type}/g, extra.type || 'alliance')
        .replace(/{date}/g, now.toLocaleDateString('es-ES'));
}

async function sendAudit(guild, title, desc, color = '#5865F2') {
    const conf = await db.get(`config_${guild.id}`) || {};
    if (!conf.logChannel) return;
    const ch = guild.channels.cache.get(conf.logChannel);
    if (ch && ch.type === ChannelType.GuildText) {
        ch.send({ embeds: [new EmbedBuilder().setTitle(`🛡️ ${title}`).setDescription(desc).setColor(color).setTimestamp()] }).catch(() => {});
    }
}

// ==========================================
// 📈 TRACKING DIFERENCIAL DE INVITACIONES
// ==========================================
client.once('ready', async () => {
    console.log(`🤖 Mizuki (Nova Clone) operativo: ${client.user.tag}`);
    for (const [id, g] of client.guilds.cache) {
        try { const invs = await g.invites.fetch(); invitesCache.set(id, new Map(invs.map(i => [i.code, i.uses]))); } catch {}
    }
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    try { await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commandsData }); } catch (e) { console.error(e); }
});

client.on('guildMemberAdd', async (member) => {
    const { guild } = member;
    try {
        const oldInvs = invitesCache.get(guild.id);
        const newInvs = await guild.invites.fetch();
        invitesCache.set(guild.id, new Map(newInvs.map(i => [i.code, i.uses])));
        if (!oldInvs) return;
        const used = newInvs.find(i => i.uses > (oldInvs.get(i.code) || 0));
        if (used && used.inviter) {
            await db.set(`inviter_${guild.id}_${member.id}`, used.inviter.id);
            await db.add(`stats_invites_${guild.id}_${used.inviter.id}`, 1);
            await sendAudit(guild, 'Tracking de Entrada', `El usuario ${member} ingresó usando el código \`${used.code}\` de <@${used.inviter.id}>. Total usos inviter: \`${used.uses}\``, '#2ecc71');
        }
    } catch {}
});

// ==========================================
// 📜 MAPEO Y VALIDACIÓN ESTRICTA DE COMANDOS SLASH
// ==========================================
const commandsData = [
    new SlashCommandBuilder().setName('help').setDescription('Muestra el panel corporativo de ayuda global'),
    new SlashCommandBuilder().setName('variables').setDescription('Muestra la lista de variables dinámicas soportadas estilo Luminous Nova'),
    new SlashCommandBuilder().setName('lang').setDescription('Cambia los parámetros de idioma regional del sistema').addStringOption(o => o.setName('lang').setDescription('Idioma destino').setRequired(true).addChoices({name:'Español',value:'es'},{name:'English',value:'en'})),
    
    // Subcomandos avanzados de configuración estructural (/set ...)
    new SlashCommandBuilder().setName('set').setDescription('Configuración avanzada del bot corporativo')
        .addSubcommand(s => s.setName('allychannel').setDescription('Establece el canal de publicación de alianzas').addChannelOption(o => o.setName('canal').setDescription('Canal de texto').setRequired(true)))
        .addSubcommand(s => s.setName('affychannel').setDescription('Establece el canal de publicación de afiliaciones').addChannelOption(o => o.setName('canal').setDescription('Canal de texto').setRequired(true)))
        .addSubcommand(s => s.setName('logchannel').setDescription('Establece el canal para registros de auditoría interna').addChannelOption(o => o.setName('canal').setDescription('Canal de texto').setRequired(true)))
        .addSubcommand(s => s.setName('allyping').setDescription('Define el rol/mención para anuncios de alianzas').addRoleOption(o => o.setName('rol').setDescription('Rol a mencionar').setRequired(true)))
        .addSubcommand(s => s.setName('affyping').setDescription('Define el rol/mención para anuncios de afiliaciones').addRoleOption(o => o.setName('rol').setDescription('Rol a mencionar').setRequired(true)))
        .addSubcommand(s => s.setName('allymessage').setDescription('Configura el mensaje base/embed para alianzas').addStringOption(o => o.setName('texto').setDescription('Texto base con variables Nova').setRequired(true)))
        .addSubcommand(s => s.setName('affymessage').setDescription('Configura el mensaje base/embed para afiliaciones').addStringOption(o => o.setName('texto').setDescription('Texto base con variables Nova').setRequired(true))),
    
    // Subcomandos de Gestión de Partners (/partner ...)
    new SlashCommandBuilder().setName('partner').setDescription('Administración directa del registro de partners')
        .addSubcommand(s => s.setName('add').setDescription('Registra un partner de forma manual').addUserOption(o => o.setName('user').setDescription('Representante corporativo').setRequired(true)).addStringOption(o => o.setName('tipo').setDescription('Estrategia de relación').setRequired(true).addChoices({name:'Alianza',value:'alliance'},{name:'Afiliación',value:'affiliation'})))
        .addSubcommand(s => s.setName('remove').setDescription('Remueve a un usuario de los registros históricos').addUserOption(o => o.setName('user').setDescription('Representante a remover').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('Lista los partners activos dentro de la base de datos del gremio'))
        .addSubcommand(s => s.setName('info').setDescription('Muestra las métricas detalladas de un partner específico').addUserOption(o => o.setName('user').setDescription('Partner a consultar').setRequired(true)))
        .addSubcommand(s => s.setName('ranking').setDescription('Muestra el TOP de partners según rendimiento de invitaciones'))
        .addSubcommand(s => s.setName('resetstats').setDescription('Puga todas las métricas de invitaciones del servidor de forma irreversible')),
    
    // Subcomandos de Envío y Formularios de Solicitudes (/request ...)
    new SlashCommandBuilder().setName('request').setDescription('Enrutamiento interactivo de propuestas externas')
        .addSubcommand(s => s.setName('ally').setDescription('Envía una postulación formal para alianza').addStringOption(o => o.setName('texto').setDescription('Texto descriptivo de tu servidor').setRequired(true)))
        .addSubcommand(s => s.setName('affy').setDescription('Envía una postulación formal para afiliación').addStringOption(o => o.setName('texto').setDescription('Texto descriptivo de tu servidor').setRequired(true)))
        .addSubcommand(s => s.setName('panel').setDescription('Despliega un panel fijo interactivo con botones de postulación').addChannelOption(o => o.setName('canal').setDescription('Canal de destino').setRequired(true)))
        .addSubcommand(s => s.setName('cooldown').setDescription('Define el tiempo de espera anti-spam en minutos').addIntegerOption(o => o.setName('minutos').setDescription('Minutos de cooldown').setRequired(true))),

    // Subcomandos de gestión de copias de seguridad de datos (/backup ...)
    new SlashCommandBuilder().setName('backup').setDescription('Sistema integrado de preservación de bases de datos')
        .addSubcommand(s => s.setName('create').setDescription('Genera una instantánea cifrada de las configuraciones actuales'))
        .addSubcommand(s => s.setName('restore').setDescription('Inyecta una copia de seguridad histórica borrando los datos actuales').addStringOption(o => o.setName('id').setDescription('Identificador del backup').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('Muestra el catálogo de copias de seguridad de la infraestructura'))
        .addSubcommand(s => s.setName('delete').setDescription('Purga de forma definitiva un backup por su identificador').addStringOption(o => o.setName('id').setDescription('Identificador del backup').setRequired(true)))
].map(c => c.toJSON());

// ==========================================
// 🕹️ ENRUTADOR DINÁMICO DE INTERACCIONES
// ==========================================
client.on('interactionCreate', async (interaction) => {
    const { guild, user, member, commandName, options } = interaction;
    if (!guild) return;

    if (interaction.isChatInputCommand()) {
        const sub = options.getSubcommand(false);

        // Control administrativo estricto por jerarquías
        if (['lang', 'set', 'backup'].includes(commandName) || (commandName === 'partner' && !['list', 'ranking', 'info'].includes(sub))) {
            if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: await t(guild.id, 'NO_PERMS'), ephemeral: true });
        }

        // --- COMANDO /VARIABLES (REQUERIDO DE TUS CAPTURAS) ---
        if (commandName === 'variables') {
            const embedVars = new EmbedBuilder()
                .setTitle('📦 Variables Soportadas (Mizuki Engine)')
                .setColor('#5865F2')
                .setDescription('Puedes usar los siguientes marcadores en tus embeds y pings para formatear textos de forma dinámica en caliente:')
                .addFields(
                    { name: '`{user}`', value: 'Menciona al usuario representante en formato de hipervínculo.', inline: true },
                    { name: '`{username}`', value: 'Muestra el nombre plano tag sin formato de mención.', inline: true },
                    { name: '`{guild}`', value: 'Despliega el nombre oficial del servidor local.', inline: true },
                    { name: '`{membercount}`', value: 'Muestra el conteo de miembros en tiempo real.', inline: true },
                    { name: '`{invites}`', value: 'Muestra las invitaciones acumuladas del partner.', inline: true },
                    { name: '`{partner}`', value: 'Menciona el rol o usuario partner asociado.', inline: true },
                    { name: '`{type}`', value: 'Devuelve `alliance` o `affiliation` según proceda.', inline: true },
                    { name: '`{date}`', value: 'Inserta la marca cronológica en formato DD/MM/AAAA.', inline: true }
                )
                .setFooter({ text: 'Mizuki • Sistema estilo Luminous Nova' });
            return interaction.reply({ embeds: [embedVars] });
        }

        if (commandName === 'help') {
            return interaction.reply({ content: '💡 **Mizuki Command Center**: Utiliza `/variables` para ver la sintaxis dinámicas o usa las ramas principales `/set`, `/partner`, `/request` y `/backup` para administrar el bot.' });
        }

        // --- MANEJADOR DE LA RAMA /SET ---
        if (commandName === 'set') {
            const val = options.getChannel('canal')?.id || options.getRole('rol')?.id || options.getString('texto');
            await db.set(`config_${guild.id}.${sub}`, val);
            return interaction.reply({ content: await t(guild.id, 'CONFIG_SAVED') });
        }

        // --- MANEJADOR DE LA RAMA /REQUEST ---
        if (commandName === 'request') {
            if (sub === 'ally' || sub === 'affy') {
                const limit = (await db.get(`config_${guild.id}.cooldown`) || 5) * 60 * 1000;
                const last = cooldowns.get(`${guild.id}_${user.id}`);
                if (last && (Date.now() - last < limit)) return interaction.reply({ content: await t(guild.id, 'COOLDOWN', { time: Math.ceil((limit - (Date.now() - last)) / 1000) }), ephemeral: true });

                const conf = await db.get(`config_${guild.id}`) || {};
                const targetChannelId = sub === 'ally' ? conf.allychannel : conf.affychannel;
                const ch = guild.channels.cache.get(targetChannelId);
                if (!ch) return interaction.reply({ content: '❌ El canal administrativo destino para esta acción no se encuentra configurado.', ephemeral: true });

                cooldowns.set(`${guild.id}_${user.id}`, Date.now());
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`apr_${user.id}_${sub}`).setLabel('Aprobar').setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId(`den_${user.id}_${sub}`).setLabel('Rechazar').setStyle(ButtonStyle.Danger)
                );
                
                await ch.send({ 
                    embeds: [new EmbedBuilder().setTitle(`📩 Propuesta de ${sub === 'ally' ? 'Alianza' : 'Afiliación'}`).setDescription(options.getString('texto')).addFields({ name: 'Remitente', value: `${user} (\`${user.id}\`)` }).setColor('#f1c40f').setTimestamp()], 
                    components: [row] 
                });
                return interaction.reply({ content: await t(guild.id, 'REQ_SENT'), ephemeral: true });
            }
            
            if (sub === 'panel') {
                const targetCh = options.getChannel('canal');
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId('req_ally_btn').setLabel('Postular Alianza').setStyle(ButtonStyle.Primary).setEmoji('🤝'),
                    new ButtonBuilder().setCustomId('req_affy_btn').setLabel('Postular Afiliación').setStyle(ButtonStyle.Secondary).setEmoji('🌸')
                );
                await targetCh.send({ embeds: [new EmbedBuilder().setTitle('📥 Panel Central de Solicitudes').setDescription('Haz clic en el botón correspondiente a la categoría que deseas postular para tu servidor. Asegúrate de cumplir con los requisitos establecidos.').setColor('#5865F2')], components: [row] });
                return interaction.reply({ content: '✅ Panel central interactivo desplegado con éxito.', ephemeral: true });
            }
            
            if (sub === 'cooldown') {
                await db.set(`config_${guild.id}.cooldown`, options.getInteger('minutos'));
                return interaction.reply({ content: await t(guild.id, 'CONFIG_SAVED') });
            }
        }

        // --- MANEJADOR DE LA RAMA /PARTNER ---
        if (commandName === 'partner') {
            if (sub === 'add') {
                const u = options.getUser('user'), type = options.getString('tipo');
                await db.push(`partners_${guild.id}`, { userId: u.id, type, date: new Date().toISOString() });
                await sendAudit(guild, 'Partner Vinculado', `Staff: ${user} | Partner: ${u} [${type}]`, '#2ecc71');
                return interaction.reply({ content: `🤝 Usuario **${u.username}** indexado de forma manual exitosamente.` });
            }
            if (sub === 'list') {
                const list = await db.get(`partners_${guild.id}`) || [];
                if (!list.length) return interaction.reply({ content: '📂 La base de datos de partners del gremio se encuentra vacía.' });
                return interaction.reply({ embeds: [new EmbedBuilder().setTitle('🤝 Catálogo de Partners Registrados').setColor('#34495e').setDescription(list.map((p, i) => `**${i+1}.** <@${p.userId}> | Tipo: \`${p.type}\``).join('\n'))] });
            }
            if (sub === 'ranking') {
                const list = await db.get(`partners_${guild.id}`) || [], parsed = [];
                for (const p of list) { parsed.push({ id: p.userId, count: await db.get(`stats_invites_${guild.id}_${p.userId}`) || 0 }); }
                parsed.sort((a, b) => b.count - a.count);
                const top = parsed.slice(0, 10).map((p, i) => `**#${i+1}** <@${p.id}> — Invitaciones: \`${p.count}\``).join('\n') || 'Sin métricas indexadas.';
                return interaction.reply({ embeds: [new EmbedBuilder().setTitle('📊 Ranking General de Partners').setColor('#9b59b6').setDescription(top)] });
            }
            if (sub === 'info') {
                const u = options.getUser('user');
                const invs = await db.get(`stats_invites_${guild.id}_${u.id}`) || 0;
                return interaction.reply({ embeds: [new EmbedBuilder().setTitle(`ℹ️ Datos Corporativos: ${u.username}`).setColor('#3498db').setDescription(`• Mención: ${u}\n• Identificador único: \`${u.id}\`\n• Invitaciones Traídas: \`${invs}\``)] });
            }
            if (sub === 'resetstats') {
                const keys = await db.get(`partners_${guild.id}`) || [];
                for(const p of keys) { await db.set(`stats_invites_${guild.id}_${p.userId}`, 0); }
                return interaction.reply({ content: '🗑️ Todas las métricas de rendimiento han sido seteadas a cero.' });
            }
            if (sub === 'remove') {
                const u = options.getUser('user');
                let list = await db.get(`partners_${guild.id}`) || [];
                const res = list.filter(p => p.userId !== u.id);
                if (list.length === res.length) return interaction.reply({ content: await t(guild.id, 'NOT_FOUND'), ephemeral: true });
                await db.set(`partners_${guild.id}`, res);
                return interaction.reply({ content: '🗑️ Registro histórico depurado.' });
            }
        }

        // --- MANEJADOR DE LA RAMA /BACKUP ---
        if (commandName === 'backup') {
            if (sub === 'create') {
                const id = `Mizuki-${Math.random().toString(36).substr(2, 5).toUpperCase()}`;
                const data = { config: await db.get(`config_${guild.id}`) || {}, partners: await db.get(`partners_${guild.id}`) || [], date: new Date().toISOString() };
                await db.set(`backups_${guild.id}.${id}`, data);
                return interaction.reply({ content: `💾 Instantánea estructural generada con éxito. ID: \`${id}\`` });
            }
            if (sub === 'restore') {
                const id = options.getString('id'), b = await db.get(`backups_${guild.id}.${id}`);
                if (!b) return interaction.reply({ content: await t(guild.id, 'NOT_FOUND'), ephemeral: true });
                await db.set(`config_${guild.id}`, b.config); await db.set(`partners_${guild.id}`, b.partners);
                return interaction.reply({ content: `🔄 Punto de restauración inyectado con éxito: \`${id}\`` });
            }
            if (sub === 'list') {
                const bks = await db.get(`backups_${guild.id}`) || {};
                const keys = Object.keys(bks);
                if (!keys.length) return interaction.reply({ content: '💾 Ninguna copia de seguridad alojada en el volumen local.' });
                return interaction.reply({ content: `📂 **Copias de Seguridad Disponibles:**\n${keys.map(k => `• \`${k}\` — Sincronizado: ${new Date(bks[k].date).toLocaleDateString()}`).join('\n')}` });
            }
            if (sub === 'delete') {
                const id = options.getString('id');
                await db.delete(`backups_${guild.id}.${id}`);
                return interaction.reply({ content: '🗑️ Backup eliminado de los registros locales.' });
            }
        }
    }

    // ==========================================
    // 🔘 MANEJADOR INTERACTIVO DE BOTONES Y FORMULARIOS
    // ==========================================
    if (interaction.isButton()) {
        const { customId } = interaction;
        
        if (customId === 'req_ally_btn' || customId === 'req_affy_btn') {
            return interaction.reply({ content: `💡 Para postularte, utiliza el comando de barra interactivo correspondiente:\n${customId === 'req_ally_btn' ? '`/request ally [texto]`' : '`/request affy [texto]`'}`, ephemeral: true });
        }

        if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return;
        const [action, targetId, type] = customId.split('_');
        if (action !== 'apr' && action !== 'den') return;
        await interaction.deferUpdate();

        if (action === 'apr') {
            await db.push(`partners_${guild.id}`, { userId: targetId, type, date: new Date().toISOString() });
            const targetUser = await client.users.fetch(targetId).catch(() => null);
            if (targetUser) {
                const conf = await db.get(`config_${guild.id}`) || {};
                const defaultMsg = "🤝 Tu propuesta en **{guild}** ha sido procesada de forma aprobatoria.";
                const storedMsg = type === 'ally' ? conf.allymessage : conf.affymessage;
                await targetUser.send({ content: parseNovaVariables(storedMsg || defaultMsg, targetUser, guild, {}, { type }) }).catch(() => {});
            }
            await interaction.editReply({ content: `✅ Propuesta corporativa aprobada por ${user}.`, components: [] });
            await sendAudit(guild, 'Propuesta Aprobada', `Categoría: \`${type}\` | Representante: <@${targetId}> | Aprobado por: ${user}`, '#2ecc71');
        } else {
            await interaction.editReply({ content: `❌ Propuesta cancelada/denegada por ${user}.`, components: [] });
            await sendAudit(guild, 'Propuesta Denegada', `Categoría: \`${type}\` | Remitente: <@${targetId}> | Desestimado por: ${user}`, '#e74c3c');
        }
    }
});

// ==========================================
// 📡 INTERFAZ WEB API REST COMPLETA
// ==========================================
const app = express();
app.use(express.json());

const checkSecret = (req, res, next) => {
    const auth = req.headers['authorization'];
    if (!auth || auth !== `Bearer ${API_SECRET}`) return res.status(401).json({ error: '🔒 Token inválido o ausente' });
    next();
};

app.get('/health', (req, res) => res.json({ status: 'OK', ping: client.ws.ping }));
app.get('/api/guild/:id/stats', checkSecret, async (req, res) => res.json(await db.get(`stats_count_${req.params.id}`) || {}));
app.get('/api/guild/:id/config', checkSecret, async (req, res) => res.json(await db.get(`config_${req.params.id}`) || {}));
app.get('/api/guild/:id/partners', checkSecret, async (req, res) => res.json(await db.get(`partners_${req.params.id}`) || []));
app.get('/api/guild/:id/backups', checkSecret, async (req, res) => res.json(await db.get(`backups_${req.params.id}`) || {}));

app.listen(PORT ||
