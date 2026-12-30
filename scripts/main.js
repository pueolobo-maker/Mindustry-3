Events.on(ContentInitEvent, e => {
    const modPrefix = "research-cheat-mod-";
    const readerBlock = Vars.content.block(modPrefix + "derelict-reader");
    const processorBlock = Vars.content.block(modPrefix + "research-processor");
    const transmitterBlock = Vars.content.block(modPrefix + "research-transmitter");
    const receiverBlock = Vars.content.block(modPrefix + "research-receiver");

    if(readerBlock == null || processorBlock == null) return;

    const scanRange = 40; // 5 tiles
    const linkRange = 80; // 10 tiles
    const scanTimeRequired = 300; // 5 seconds

    // Stores wreckage from destroyed derelict buildings: [{x, y, block}]
    let destroyedDerelicts = [];

    // Returns a unique storage key for the current campaign sector (or null outside campaign)
    function getSectorWreckStorageKey(){
        if(!Vars.state.isCampaign()) return null;
        let sector = Vars.state.getSector();
        if(sector == null || sector.planet == null) return null;
        return modPrefix + "wrecks-" + sector.planet.name + "-" + sector.id;
    }

    // Save the current sector's wreckage list to Core.settings
    function saveSectorWrecks(){
        let key = getSectorWreckStorageKey();
        if(key == null) return;

        let serialized = [];
        for(let i = 0; i < destroyedDerelicts.length; i++){
            let w = destroyedDerelicts[i];
            serialized.push(Math.round(w.x) + ":" + Math.round(w.y) + ":" + w.block.name);
        }
        Core.settings.put(key, serialized.join(";"));
    }

    // Load saved wreckage for the current sector when entering/reloading it
    function loadSectorWrecks(){
        destroyedDerelicts = [];
        let key = getSectorWreckStorageKey();
        if(key == null) return;

        let raw = Core.settings.getString(key, "");
        if(raw === "") return;

        let entries = raw.split(";");
        for(let i = 0; i < entries.length; i++){
            let parts = entries[i].split(":");
            if(parts.length === 3){
                let wx = parseFloat(parts[0]);
                let wy = parseFloat(parts[1]);
                let b = Vars.content.block(parts[2]);
                if(b != null && b.techNode != null){
                    destroyedDerelicts.push({ x: wx, y: wy, block: b });
                }
            }
        }
    }

    // Load saved wrecks whenever a sector loads
    Events.on(WorldLoadEvent, () => {
        loadSectorWrecks();
    });

    // Record any Team.derelict building when it gets destroyed and persist it
    Events.on(BlockDestroyEvent, event => {
        let build = event.tile.build;
        if(build != null && build.team == Team.derelict && build.block != null && build.block.techNode != null){
            destroyedDerelicts.push({
                x: build.x,
                y: build.y,
                block: build.block
            });
            saveSectorWrecks();
        }
    });

    function getCampaignStorageKey(){
        if(!Vars.state.isCampaign()) return null;
        let planet = Vars.state.getPlanet();
        let planetName = planet != null ? planet.name : "default";
        return modPrefix + "transmitted-blueprints-" + planetName;
    }

    function queueBlueprint(blockName){
        let key = getCampaignStorageKey();
        if(key == null) return;

        let raw = Core.settings.getString(key, "");
        let list = raw === "" ? [] : raw.split(",");
        if(list.indexOf(blockName) === -1){
            list.push(blockName);
            Core.settings.put(key, list.join(","));
        }
    }

    function popBlueprint(){
        let key = getCampaignStorageKey();
        if(key == null) return null;

        let raw = Core.settings.getString(key, "");
        if(raw === "") return null;
        let list = raw.split(",");
        let next = list.shift();
        Core.settings.put(key, list.join(","));
        return next;
    }

    function isAlreadyQueued(blockName){
        let key = getCampaignStorageKey();
        if(key == null) return false;

        let raw = Core.settings.getString(key, "");
        if(raw === "") return false;
        return raw.split(",").indexOf(blockName) !== -1;
    }

    // 1. READER: Scans intact derelicts OR persisted wreckage
    readerBlock.buildType = () => extend(Building, {
        scanTimer: 0,

        updateTile(){
            if(this.power == null || this.power.status < 0.5) return;

            let hasLocalProc = false;
            let hasTransmitter = false;

            Vars.indexer.eachBlock(this.team, this.x, this.y, linkRange, b => b.efficiency > 0.5, b => {
                if(b.block == processorBlock) hasLocalProc = true;
                if(transmitterBlock != null && b.block == transmitterBlock) hasTransmitter = true;
            });

            if(!hasLocalProc && !hasTransmitter){
                this.scanTimer = 0;
                return;
            }

            let foundDerelict = null;
            let inCampaign = Vars.state.isCampaign();

            // Check 1: Intact derelict buildings nearby
            Vars.indexer.eachBlock(Team.derelict, this.x, this.y, scanRange, b => {
                if(b.block == null || b.block.techNode == null) return false;
                if(inCampaign && (b.block.unlocked() || isAlreadyQueued(b.block.name))) return false;
                return true;
            }, b => {
                foundDerelict = b.block;
            });

            // Check 2: Persisted wreckage of derelict buildings destroyed in this sector
            if(foundDerelict == null){
                for(let i = 0; i < destroyedDerelicts.length; i++){
                    let wreck = destroyedDerelicts[i];
                    if(Mathf.within(this.x, this.y, wreck.x, wreck.y, scanRange)){
                        if(!inCampaign || (!wreck.block.unlocked() && !isAlreadyQueued(wreck.block.name))){
                            foundDerelict = wreck.block;
                            break;
                        }
                    }
                }
            }

            if(foundDerelict != null){
                this.scanTimer += this.edelta();
                if(Mathf.chance(0.1)) Fx.placeBlock.at(this.x, this.y);

                if(this.scanTimer >= scanTimeRequired){
                    if(!inCampaign){
                        Fx.placeBlock.at(this.x, this.y);
                        Vars.ui.showInfoToast("[Sandbox Test] Scanned: " + foundDerelict.localizedName, 3);
                    }else if(hasLocalProc){
                        foundDerelict.unlock();
                        Fx.upgradeCore.at(this.x, this.y);
                        Vars.ui.showInfoToast("Researched: " + foundDerelict.localizedName, 4);
                    }else if(hasTransmitter){
                        queueBlueprint(foundDerelict.name);
                        Fx.launch.at(this.x, this.y);
                        Vars.ui.showInfoToast("Transmitted blueprint: " + foundDerelict.localizedName, 4);
                    }
                    this.scanTimer = 0;
                }
            }else{
                this.scanTimer = 0;
            }
        }
    });

    // 2. RECEIVER: Downloads campaign-queued blueprints when near a powered Research Processor
    if(receiverBlock != null){
        receiverBlock.buildType = () => extend(Building, {
            downloadTimer: 0,

            updateTile(){
                if(!Vars.state.isCampaign()) return;
                if(this.power == null || this.power.status < 0.5) return;

                let hasLocalProc = false;
                Vars.indexer.eachBlock(this.team, this.x, this.y, linkRange, b => {
                    return b.block == processorBlock && b.efficiency > 0.5;
                }, b => {
                    hasLocalProc = true;
                });

                if(!hasLocalProc){
                    this.downloadTimer = 0;
                    return;
                }

                let key = getCampaignStorageKey();
                if(key != null && Core.settings.getString(key, "") !== ""){
                    this.downloadTimer += this.edelta();
                    if(this.downloadTimer >= 180){
                        let blockName = popBlueprint();
                        let target = Vars.content.block(blockName);
                        if(target != null && !target.unlocked()){
                            target.unlock();
                            Fx.upgradeCore.at(this.x, this.y);
                            Vars.ui.showInfoToast("Received & unlocked: " + target.localizedName, 4);
                        }
                        this.downloadTimer = 0;
                    }
                }else{
                    this.downloadTimer = 0;
                }
            }
        });
    }
});
Events.on(ClientLoadEvent, () => {
    let addedResetBtn = false;

    Vars.ui.planet.shown(() => {
        if(addedResetBtn) return;
        addedResetBtn = true;

        Vars.ui.planet.fill(cons(t => {
            t.top().left().marginLeft(12).marginTop(175);
            t.button("Reset Ruins", Icon.refresh, () => {
                try{
                    let sector = Vars.ui.planet.selected != null
                        ? Vars.ui.planet.selected
                        : (Vars.ui.planet.state != null ? Vars.ui.planet.state.sector : null);

                    if(sector == null){
                        Vars.ui.showInfoToast("Select a sector on the planet map first.", 3);
                        return;
                    }
                    if(sector.hasBase()){
                        Vars.ui.showInfoToast("Click Stats -> Abandon on this sector first.", 4);
                        return;
                    }

                    let sectorName = typeof sector.name === "function" ? sector.name() : String(sector.name);
                    let file = Vars.saveDirectory.child("sector-" + sector.planet.name + "-" + sector.id + ".msav");
                    let bak = Vars.saveDirectory.child("sector-" + sector.planet.name + "-" + sector.id + ".msav.bak");

                    if(file.exists() || bak.exists()){
                        Vars.ui.showConfirm("Reset Ruins", "Reset derelict ruins for " + sectorName + "?", () => {
                            if(file.exists()) file.delete();
                            if(bak.exists()) bak.delete();
                            if(sector.save != null) sector.save = null;
                            Vars.ui.showInfoToast("Ruins restored for " + sectorName + "! Click Go to launch.", 4);
                        });
                    }else{
                        Vars.ui.showInfoToast(sectorName + " already has fresh ruins.", 3);
                    }
                }catch(err){
                    Vars.ui.showInfoToast("Error: " + err, 5);
                }
            }).size(210, 50);
        }));
    });
});
