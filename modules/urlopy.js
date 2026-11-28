const fs = require("node:fs");
const path = require("node:path");
const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags
} = require("discord.js");

const DATA_DIR = process.env.SW_DATA_DIR || path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "urlopy.json");
const APPROVER_RANKS = ["Generał", "Generał inspektor"];
const TYPES = ["Wypoczynkowy", "Na żądanie", "Okolicznościowy", "Bezpłatny", "Zdrowotny", "Inny"];

function load() {
  try {
    const value = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return Array.isArray(value.requests) ? value : { requests: [] };
  } catch { return { requests: [] }; }
}
const db = load();
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function dateValue(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T12:00:00Z");
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}
function fmt(value) { return new Date(value + "T12:00:00Z").toLocaleDateString("pl-PL", { timeZone: "UTC" }); }
function days(from, to) { return Math.round((dateValue(to) - dateValue(from)) / 86400000) + 1; }
function activeStatus(r) { return r.status === "zatwierdzony" && dateValue(r.to) >= new Date(new Date().toISOString().slice(0,10) + "T12:00:00Z"); }
function isApprover(member) {
  const roles = member?.roles?.cache;
  return Boolean(roles?.some(role => APPROVER_RANKS.includes(role.name)));
}
function card(r) {
  const status = r.status === "oczekujący" ? "🟡 OCZEKUJE" : r.status === "zatwierdzony" ? "🟢 ZATWIERDZONY" : r.status === "odrzucony" ? "🔴 ODRZUCONY" : "⚪ ZAKOŃCZONY";
  return new EmbedBuilder().setColor(r.status === "zatwierdzony" ? 0x2ecc71 : r.status === "odrzucony" ? 0xe74c3c : 0xf1c40f)
    .setTitle("✈️ WNIOSEK URLOPOWY SW")
    .setDescription(`**Funkcjonariusz:** <@${r.userId}>\n**Rodzaj urlopu:** ${r.type}\n**Termin:** ${fmt(r.from)} – ${fmt(r.to)} (${days(r.from, r.to)} dni)\n**Uzasadnienie:** ${r.reason}\n**Status:** ${status}${r.decidedBy ? `\n**Rozpatrzył:** <@${r.decidedBy}>` : ""}${r.decisionReason ? `\n**Uzasadnienie decyzji:** ${r.decisionReason}` : ""}`)
    .setFooter({ text: `Numer wniosku: ${r.id} • Służba Więzienna` }).setTimestamp(new Date(r.createdAt));
}
const commands = [
  new SlashCommandBuilder().setName("urlop").setDescription("Złóż wniosek urlopowy – otwiera formularz."),
  new SlashCommandBuilder().setName("urlopy").setDescription("Wyświetla oczekujące wnioski urlopowe."),
  new SlashCommandBuilder().setName("moj-urlop").setDescription("Sprawdź urlopy swoje lub wskazanego funkcjonariusza.")
    .addUserOption(o => o.setName("osoba").setDescription("Funkcjonariusz (opcjonalnie)").setRequired(false)),
  new SlashCommandBuilder().setName("kalendarz-urlopow").setDescription("Pokaż zatwierdzone i trwające urlopy."),
  new SlashCommandBuilder().setName("historia-urlopow").setDescription("Pokaż archiwum rozpatrzonych wniosków.")
    .addUserOption(o => o.setName("osoba").setDescription("Filtruj po funkcjonariuszu").setRequired(false)),
  new SlashCommandBuilder().setName("statystyki-urlopow").setDescription("Pokaż statystyki systemu urlopowego.")
].map(c => c.toJSON());

function registerUrlopyModule(client, getMember) {
  client.on("interactionCreate", async interaction => {
    try {
      if (interaction.isChatInputCommand()) {
        const name = interaction.commandName;
        if (!commands.some(c => c.name === name)) return;
        if (name === "urlop") {
          const modal = new ModalBuilder().setCustomId("sw_urlop_form").setTitle("✈️ Wniosek urlopowy");
          const from = new TextInputBuilder().setCustomId("from").setLabel("Data rozpoczęcia (RRRR-MM-DD)").setStyle(TextInputStyle.Short).setPlaceholder("2026-12-01").setRequired(true).setMaxLength(10);
          const to = new TextInputBuilder().setCustomId("to").setLabel("Data zakończenia (RRRR-MM-DD)").setStyle(TextInputStyle.Short).setPlaceholder("2026-12-07").setRequired(true).setMaxLength(10);
          const type = new TextInputBuilder().setCustomId("type").setLabel("Rodzaj urlopu").setStyle(TextInputStyle.Short).setPlaceholder("Wypoczynkowy / Na żądanie / Okolicznościowy / ...").setRequired(true).setMaxLength(40);
          const reason = new TextInputBuilder().setCustomId("reason").setLabel("Uzasadnienie wniosku").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900);
          const signature = new TextInputBuilder().setCustomId("signature").setLabel("Imię i nazwisko / podpis funkcjonariusza").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100);
          modal.addComponents(...[from,to,type,reason,signature].map(x => new ActionRowBuilder().addComponents(x)));
          return interaction.showModal(modal);
        }
        if (name === "urlopy") {
          const pending = db.requests.filter(r => r.status === "oczekujący").sort((a,b) => a.createdAt.localeCompare(b.createdAt));
          if (!pending.length) return interaction.reply({ content: "📭 Brak oczekujących wniosków urlopowych.", flags: MessageFlags.Ephemeral });
          const embeds = pending.slice(0, 10).map(card);
          const rows = pending.slice(0, 5).map(r => new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`sw_urlop_ok:${r.id}`).setLabel(`Zatwierdź #${r.id}`).setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`sw_urlop_no:${r.id}`).setLabel(`Odrzuć #${r.id}`).setStyle(ButtonStyle.Danger)
          ));
          return interaction.reply({ embeds, components: rows, flags: MessageFlags.Ephemeral });
        }
        if (name === "moj-urlop") {
          const user = interaction.options.getUser("osoba") || interaction.user;
          const list = db.requests.filter(r => r.userId === user.id).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,10);
          if (!list.length) return interaction.reply({ content: `📭 Brak wniosków urlopowych dla ${user}.`, flags: MessageFlags.Ephemeral });
          return interaction.reply({ content: `Urlopy funkcjonariusza ${user}:`, embeds: list.map(card), flags: MessageFlags.Ephemeral });
        }
        if (name === "kalendarz-urlopow") {
          const list = db.requests.filter(activeStatus).sort((a,b) => a.from.localeCompare(b.from)).slice(0,20);
          return interaction.reply({ content: list.length ? "📅 **Zatwierdzone i trwające urlopy:**" : "Brak aktualnych lub nadchodzących urlopów.", embeds: list.map(card), flags: MessageFlags.Ephemeral });
        }
        if (name === "historia-urlopow") {
          const user = interaction.options.getUser("osoba");
          const list = db.requests.filter(r => r.status !== "oczekujący" && (!user || r.userId === user.id)).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,10);
          return interaction.reply({ content: list.length ? "📚 **Historia urlopów:**" : "Brak wpisów w historii.", embeds: list.map(card), flags: MessageFlags.Ephemeral });
        }
        if (name === "statystyki-urlopow") {
          const all = db.requests;
          const count = status => all.filter(r => r.status === status).length;
          const embed = new EmbedBuilder().setTitle("📊 STATYSTYKI URLOPOWE SW").setColor(0x3498db)
            .setDescription(`**Wszystkie wnioski:** ${all.length}\n🟡 Oczekujące: ${count("oczekujący")}\n🟢 Zatwierdzone: ${count("zatwierdzony")}\n🔴 Odrzucone: ${count("odrzucony")}\n⚪ Zakończone: ${count("zakończony")}`);
          return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }
      }
      if (interaction.isModalSubmit() && interaction.customId === "sw_urlop_form") {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const from = interaction.fields.getTextInputValue("from").trim();
        const to = interaction.fields.getTextInputValue("to").trim();
        const start = dateValue(from), end = dateValue(to);
        if (!start || !end || end < start) return interaction.editReply("❌ Podaj prawidłowe daty, a data zakończenia nie może być wcześniejsza od rozpoczęcia.");
        const today = new Date(new Date().toISOString().slice(0,10) + "T12:00:00Z");
        if (start < today) return interaction.editReply("❌ Nie można złożyć wniosku z datą rozpoczęcia w przeszłości.");
        if (days(from,to) > 60) return interaction.editReply("❌ Jeden wniosek może obejmować maksymalnie 60 dni.");
        const type = interaction.fields.getTextInputValue("type").trim();
        if (!TYPES.some(t => t.toLowerCase() === type.toLowerCase())) return interaction.editReply(`❌ Nieprawidłowy rodzaj urlopu. Dozwolone: ${TYPES.join(", ")}.`);
        const overlap = db.requests.some(r => r.userId === interaction.user.id && ["oczekujący","zatwierdzony"].includes(r.status) && !(end < dateValue(r.from) || start > dateValue(r.to)));
        if (overlap) return interaction.editReply("❌ Masz już oczekujący lub zatwierdzony wniosek obejmujący ten termin.");
        const member = getMember(interaction.user.id);
        const id = (db.nextId || 1);
        const request = { id, userId: interaction.user.id, signature: interaction.fields.getTextInputValue("signature").trim(), rank: member?.rank || "Nieustalony", type: TYPES.find(t => t.toLowerCase() === type.toLowerCase()), from, to, reason: interaction.fields.getTextInputValue("reason").trim(), status: "oczekujący", createdAt: new Date().toISOString(), guildId: interaction.guildId };
        db.nextId = id + 1; db.requests.push(request); save();
        const channelId = process.env.URLOPY_CHANNEL_ID;
        const channel = channelId ? await interaction.guild.channels.fetch(channelId).catch(() => null) : interaction.guild.channels.cache.find(c => c.name === "✈️urlop" || c.name === "urlop");
        if (!channel?.isTextBased()) return interaction.editReply(`⚠️ Wniosek #${id} zapisano, ale nie znaleziono kanału urlopowego. Ustaw URLOPY_CHANNEL_ID.`);
        const decisionRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`sw_urlop_ok:${request.id}`).setLabel("Zatwierdź").setEmoji("✅").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`sw_urlop_no:${request.id}`).setLabel("Odrzuć").setEmoji("❌").setStyle(ButtonStyle.Danger)
        );
        const sent = await channel.send({ embeds: [card(request)], components: [decisionRow] });
        request.channelId = channel.id; request.messageId = sent.id; save();
        return interaction.editReply(`✅ Wniosek #${id} został złożony i wysłany na ${channel}.`);
      }
      if (interaction.isButton() && interaction.customId.startsWith("sw_urlop_")) {
        const [buttonPrefix, rawId] = interaction.customId.split(":");
        const action = buttonPrefix.endsWith("_ok") ? "ok" : "no";
        if (!isApprover(interaction.member)) return interaction.reply({ content: "❌ Tylko Generał lub Generał inspektor może rozpatrywać wnioski urlopowe.", flags: MessageFlags.Ephemeral });
        const request = db.requests.find(r => r.id === Number(rawId));
        if (!request || request.status !== "oczekujący") return interaction.reply({ content: "❌ Ten wniosek został już rozpatrzony lub nie istnieje.", flags: MessageFlags.Ephemeral });
        const modal = new ModalBuilder().setCustomId(`sw_urlop_decision:${action}:${request.id}`).setTitle(action === "ok" ? "Zatwierdzenie urlopu" : "Odrzucenie urlopu");
        const note = new TextInputBuilder().setCustomId("note").setLabel(action === "ok" ? "Uwagi (opcjonalnie)" : "Powód odrzucenia").setStyle(TextInputStyle.Paragraph).setRequired(action !== "ok").setMaxLength(500);
        modal.addComponents(new ActionRowBuilder().addComponents(note));
        return interaction.showModal(modal);
      }
      if (interaction.isModalSubmit() && interaction.customId.startsWith("sw_urlop_decision:")) {
        if (!isApprover(interaction.member)) return interaction.reply({ content: "❌ Brak uprawnień do rozpatrywania wniosków.", flags: MessageFlags.Ephemeral });
        const [, action, rawId] = interaction.customId.split(":");
        const request = db.requests.find(r => r.id === Number(rawId));
        if (!request || request.status !== "oczekujący") return interaction.reply({ content: "❌ Wniosek został już rozpatrzony.", flags: MessageFlags.Ephemeral });
        const note = interaction.fields.getTextInputValue("note").trim();
        request.status = action === "ok" ? "zatwierdzony" : "odrzucony";
        request.decidedBy = interaction.user.id; request.decidedAt = new Date().toISOString(); request.decisionReason = note || null;
        save();
        const updated = card(request);
        const source = request.channelId ? await interaction.guild.channels.fetch(request.channelId).catch(() => null) : null;
        const msg = source && request.messageId ? await source.messages.fetch(request.messageId).catch(() => null) : null;
        if (msg) await msg.edit({ embeds: [updated], components: [] }).catch(() => {});
        const user = await client.users.fetch(request.userId).catch(() => null);
        if (user) await user.send({ embeds: [updated] }).catch(() => {});
        return interaction.reply({ content: `✅ Wniosek #${request.id} został ${request.status}.`, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    } catch (error) {
      console.error("Błąd modułu urlopowego:", error);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) await interaction.reply({ content: "❌ Wystąpił błąd modułu urlopowego.", flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  });
  return commands;
}
module.exports = { registerUrlopyModule };
