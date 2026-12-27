import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  TOPICOS_6_ANO,
  PESOS_PADRAO,
  emparelharGlobal
} from "./engine.js";

const PASTA_ATUAL = path.dirname(fileURLToPath(import.meta.url));

export function criarServidor(caminhoDb = "ponte_math_cs.db") {
  const db = new DatabaseSync(caminhoDb);
  db.exec("PRAGMA busy_timeout = 5000;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS mentores (
      id TEXT PRIMARY KEY,
      nome TEXT NOT NULL,
      topicos_json TEXT NOT NULL,
      slots_json TEXT NOT NULL,
      horas_experiencia REAL NOT NULL DEFAULT 0,
      active_pairs INTEGER NOT NULL DEFAULT 0,
      max_pairs INTEGER NOT NULL DEFAULT 2,
      CHECK (active_pairs >= 0 AND active_pairs <= max_pairs)
    );

    CREATE TABLE IF NOT EXISTS pedidos (
      id TEXT PRIMARY KEY,
      aprendiz_id TEXT NOT NULL,
      topicos_json TEXT NOT NULL,
      slots_json TEXT NOT NULL,
      objetivos_json TEXT NOT NULL DEFAULT '[]',
      estado TEXT NOT NULL DEFAULT 'pendente'
    );

    CREATE TABLE IF NOT EXISTS sessoes (
      id TEXT PRIMARY KEY,
      pedido_id TEXT NOT NULL UNIQUE,
      mentor_id TEXT NOT NULL,
      aprendiz_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      peso REAL NOT NULL,
      versao_pesos TEXT NOT NULL,
      UNIQUE (aprendiz_id, slot)
    );

    CREATE TABLE IF NOT EXISTS objetivos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sessao_id TEXT NOT NULL,
      texto TEXT NOT NULL,
      feito INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS historico_pesos (
      versao TEXT PRIMARY KEY,
      w_topico REAL NOT NULL,
      w_experiencia REAL NOT NULL,
      w_equilibrio REAL NOT NULL,
      max_por_ronda INTEGER NOT NULL,
      motivo_alteracao TEXT NOT NULL,
      criado_em TEXT NOT NULL
    );
  `);

  db.prepare(`
    INSERT OR IGNORE INTO historico_pesos
      (versao, w_topico, w_experiencia, w_equilibrio, max_por_ronda, motivo_alteracao, criado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    PESOS_PADRAO.versao,
    PESOS_PADRAO.wTopico,
    PESOS_PADRAO.wExperiencia,
    PESOS_PADRAO.wEquilibrio,
    PESOS_PADRAO.maxPorMentorNaRonda,
    "Configuração inicial para Matemática (6.º ano), Scratch e Bebras.",
    new Date().toISOString()
  );

  function reservarCapacidadeMentor(
    mentorId,
    aprendizId,
    slot,
    pedidoId,
    peso,
    versaoPesos,
    objetivosTexto = []
  ) {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const info = db
        .prepare(`
          UPDATE mentores
          SET active_pairs = active_pairs + 1
          WHERE id = ? AND active_pairs < max_pairs
        `)
        .run(mentorId);

      if (info.changes !== 1) {
        db.exec("ROLLBACK;");
        return { ok: false, motivo: "Capacidade máxima do mentor atingida." };
      }

      const sessaoId = `sessao-${pedidoId}`;
      db.prepare(`
        INSERT INTO sessoes (id, pedido_id, mentor_id, aprendiz_id, slot, peso, versao_pesos)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(sessaoId, pedidoId, mentorId, aprendizId, slot, peso, versaoPesos);

      const inserirObj = db.prepare(
        "INSERT INTO objetivos (sessao_id, texto, feito) VALUES (?, ?, 0)"
      );
      for (const texto of objetivosTexto) {
        const limpo = String(texto).trim();
        if (limpo) inserirObj.run(sessaoId, limpo);
      }

      db.prepare("UPDATE pedidos SET estado = 'emparelhado' WHERE id = ?").run(pedidoId);
      db.exec("COMMIT;");
      return { ok: true, sessaoId };
    } catch {
      db.exec("ROLLBACK;");
      return { ok: false, motivo: "Conflito de horário ou pedido duplicado." };
    }
  }

  function obterPesosAtivos() {
    const row = db
      .prepare("SELECT * FROM historico_pesos ORDER BY criado_em DESC LIMIT 1")
      .get();
    return {
      versao: row.versao,
      wTopico: row.w_topico,
      wExperiencia: row.w_experiencia,
      wEquilibrio: row.w_equilibrio,
      maxPorMentorNaRonda: row.max_por_ronda
    };
  }

  function executarLote() {
    const pesos = obterPesosAtivos();
    const mentores = db
      .prepare("SELECT * FROM mentores")
      .all()
      .map((m) => ({
        id: m.id,
        nome: m.nome,
        topicos: JSON.parse(m.topicos_json),
        slots: JSON.parse(m.slots_json),
        horasExperiencia: m.horas_experiencia,
        activePairs: m.active_pairs,
        maxPairs: m.max_pairs
      }));

    const pedidos = db
      .prepare("SELECT * FROM pedidos WHERE estado = 'pendente'")
      .all()
      .map((p) => ({
        id: p.id,
        aprendizId: p.aprendiz_id,
        topicos: JSON.parse(p.topicos_json),
        slotsDesejados: JSON.parse(p.slots_json),
        objetivosTexto: JSON.parse(p.objetivos_json || "[]")
      }));

    const mapaObjetivos = new Map(pedidos.map((p) => [p.id, p.objetivosTexto]));
    const propostos = emparelharGlobal(
      mentores,
      pedidos,
      pesos,
      pesos.maxPorMentorNaRonda
    );

    const confirmados = [];
    for (const par of propostos) {
      const r = reservarCapacidadeMentor(
        par.mentorId,
        par.aprendizId,
        par.slot,
        par.pedidoId,
        par.peso,
        pesos.versao,
        mapaObjetivos.get(par.pedidoId) || []
      );
      if (r.ok) confirmados.push({ ...par, sessaoId: r.sessaoId });
    }
    return { versaoPesos: pesos.versao, confirmados };
  }

  function taxaConclusaoPorVersao() {
    return db
      .prepare(`
        SELECT
          s.versao_pesos AS versao,
          COUNT(o.id) AS total_objetivos,
          COALESCE(SUM(o.feito), 0) AS concluidos,
          ROUND(100.0 * COALESCE(SUM(o.feito), 0) / MAX(COUNT(o.id), 1), 1) AS taxa_pct
        FROM sessoes s
        LEFT JOIN objetivos o ON o.sessao_id = s.id
        GROUP BY s.versao_pesos
      `)
      .all();
  }

  function listarSessoesComObjetivos() {
    const sessoes = db.prepare("SELECT * FROM sessoes").all();
    const buscarObjetivos = db.prepare(
      "SELECT id, texto, feito FROM objetivos WHERE sessao_id = ? ORDER BY id"
    );
    return sessoes.map((s) => ({
      ...s,
      objetivos: buscarObjetivos.all(s.id)
    }));
  }

  function lerJson(req) {
    return new Promise((resolve, reject) => {
      let corpo = "";
      req.on("data", (d) => { corpo += d; });
      req.on("end", () => {
        try { resolve(corpo ? JSON.parse(corpo) : {}); }
        catch (e) { reject(e); }
      });
    });
  }

  function responder(res, codigo, dados) {
    res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(dados));
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
        const html = fs.readFileSync(path.join(PASTA_ATUAL, "index.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }

      if (req.method === "GET" && req.url === "/engine.js") {
        const js = fs.readFileSync(path.join(PASTA_ATUAL, "engine.js"), "utf8");
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
        return res.end(js);
      }

      if (req.method === "GET" && req.url === "/estado") {
        return responder(res, 200, {
          topicosBase: TOPICOS_6_ANO,
          pesosAtivos: obterPesosAtivos(),
          mentores: db.prepare("SELECT * FROM mentores").all(),
          pedidos: db.prepare("SELECT * FROM pedidos").all(),
          sessoes: listarSessoesComObjetivos(),
          metricas: taxaConclusaoPorVersao()
        });
      }

      if (req.method === "POST" && req.url === "/mentores") {
        const b = await lerJson(req);
        const id = b.id || `m-${Date.now()}`;
        db.prepare(`
          INSERT INTO mentores (id, nome, topicos_json, slots_json, horas_experiencia, active_pairs, max_pairs)
          VALUES (?, ?, ?, ?, ?, 0, ?)
        `).run(
          id,
          String(b.nome).trim(),
          JSON.stringify(b.topicos || []),
          JSON.stringify(b.slots || []),
          Number(b.horasExperiencia || 0),
          Number(b.maxPairs || 2)
        );
        return responder(res, 201, { ok: true, id });
      }

      if (req.method === "POST" && req.url === "/pedidos") {
        const b = await lerJson(req);
        const id = b.id || `p-${Date.now()}`;
        db.prepare(`
          INSERT INTO pedidos (id, aprendiz_id, topicos_json, slots_json, objetivos_json, estado)
          VALUES (?, ?, ?, ?, ?, 'pendente')
        `).run(
          id,
          String(b.aprendizId).trim(),
          JSON.stringify(b.topicos || []),
          JSON.stringify(b.slotsDesejados || []),
          JSON.stringify(b.objetivosTexto || [])
        );
        return responder(res, 201, { ok: true, id });
      }

      if (req.method === "POST" && req.url === "/reivindicar") {
        const b = await lerJson(req);
        const r = reservarCapacidadeMentor(
          b.mentorId,
          b.aprendizId,
          b.slot,
          b.pedidoId,
          b.peso ?? 1,
          b.versaoPesos ?? PESOS_PADRAO.versao,
          b.objetivosTexto || []
        );
        return responder(res, r.ok ? 200 : 409, r);
      }

      if (req.method === "POST" && req.url === "/lotes/executar") {
        return responder(res, 200, executarLote());
      }

      if (req.method === "PATCH" && req.url === "/objetivos") {
        const b = await lerJson(req);
        const info = db
          .prepare("UPDATE objetivos SET feito = ? WHERE id = ?")
          .run(b.feito ? 1 : 0, Number(b.id));
        return responder(res, info.changes === 1 ? 200 : 404, { ok: info.changes === 1 });
      }

      if (req.method === "POST" && req.url === "/pesos") {
        const b = await lerJson(req);
        db.prepare(`
          INSERT INTO historico_pesos
            (versao, w_topico, w_experiencia, w_equilibrio, max_por_ronda, motivo_alteracao, criado_em)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          b.versao,
          Number(b.wTopico),
          Number(b.wExperiencia),
          Number(b.wEquilibrio),
          Number(b.maxPorMentorNaRonda),
          String(b.motivoAlteracao || "").trim(),
          new Date().toISOString()
        );
        return responder(res, 201, { ok: true, versao: b.versao });
      }

      if (req.method === "GET" && req.url === "/metricas/conclusao") {
        return responder(res, 200, taxaConclusaoPorVersao());
      }

      return responder(res, 404, { erro: "Rota não encontrada." });
    } catch (err) {
      return responder(res, 400, { erro: String(err.message) });
    }
  });

  // Lote agendado automático: terças (2) e quintas (4) às 18:00
  let ultimaExecucao = "";
  const agendador = setInterval(() => {
    const agora = new Date();
    const dia = agora.getDay();
    const chave = `${agora.toISOString().slice(0, 13)}:${agora.getMinutes()}`;
    if ((dia === 2 || dia === 4) && agora.getHours() === 18 && agora.getMinutes() === 0 && chave !== ultimaExecucao) {
      ultimaExecucao = chave;
      executarLote();
    }
  }, 30_000);
  agendador.unref();

  return { server, db, executarLote, taxaConclusaoPorVersao };
}

if (path.resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  const { server } = criarServidor();
  server.listen(3000, () => {
    console.log("Ponte Math & CS ativa em http://localhost:3000");
  });
}
