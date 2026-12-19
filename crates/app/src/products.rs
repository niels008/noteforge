//! Products: the things a product owner works on, one of which can be the context for the whole window.
//!
//! A product is a name plus where its knowledge lives: a notebook (`Products/<name>`), a tag (`product/<name>`),
//! and optionally Jira projects and Confluence spaces. A note or task belongs to a product when it is in the
//! notebook (or one below it) or carries the tag. Everything stays on this computer, in `products.json`.
//! Deleting a product never deletes notes, the notebook or the tag.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::service::Notes;

const MAX_PRODUCTS: usize = 30;
pub const FOLDER: &str = "Products";
pub const TAG_PREFIX: &str = "product/";
/// Colour names the window maps to its accessible tag colours; handed out in turn.
const COLORS: [&str; 8] = ["blue", "green", "amber", "red", "purple", "teal", "pink", "slate"];

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct Product {
    pub id: String,
    pub name: String,
    /// Who uses it and what for (a line or two).
    #[serde(default)]
    pub about: String,
    #[serde(default)]
    pub color: String,
    /// The product's notebook and tag (ids), when they exist.
    #[serde(default)]
    pub book: Option<String>,
    #[serde(default)]
    pub tag: Option<String>,
    /// Jira project keys such as `PAY`.
    #[serde(default)]
    pub jira_projects: Vec<String>,
    /// Confluence space keys.
    #[serde(default)]
    pub confluence_spaces: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default, TS)]
#[ts(export)]
pub struct ProductsStatus {
    pub products: Vec<Product>,
    /// The product that is the context now; none means all products.
    #[serde(default)]
    pub active: Option<String>,
}

/// The ids that belong to a product.
#[derive(Serialize, Default, Debug, TS)]
#[ts(export)]
pub struct ProductMembers {
    pub notes: Vec<String>,
    pub tasks: Vec<String>,
}

pub struct ProductsState {
    path: PathBuf,
    inner: Mutex<ProductsStatus>,
}

fn valid_key(k: &str) -> bool {
    !k.is_empty() && k.len() <= 60 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '~')
}

/// The tag of a product: `product/` and the name with dashes for spaces (a tag cannot contain spaces).
pub fn tag_name(name: &str) -> String {
    format!("{TAG_PREFIX}{}", name.split_whitespace().collect::<Vec<_>>().join("-"))
}

fn clean_name(name: &str) -> Result<String, String> {
    let n = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if n.chars().count() < 2 || n.chars().count() > 60 || n.contains(['/', '\\', ':']) {
        return Err("a product name is 2 to 60 characters and has no slash or colon".into());
    }
    Ok(n)
}

impl ProductsState {
    pub fn open(dir: &Path) -> ProductsState {
        let path = dir.join("products.json");
        let status = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        ProductsState { path, inner: Mutex::new(status) }
    }

    fn save(&self, s: &ProductsStatus) -> Result<(), String> {
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|_| "could not save the products".to_string())?;
        std::fs::rename(tmp, &self.path).map_err(|_| "could not save the products".to_string())
    }

    pub fn status(&self) -> ProductsStatus {
        self.inner.lock().unwrap().clone()
    }

    pub fn active(&self) -> Option<Product> {
        let s = self.inner.lock().unwrap();
        s.active.as_ref().and_then(|id| s.products.iter().find(|p| &p.id == id)).cloned()
    }

    /// Adds a product: its notebook `Products/<name>` and tag `product/<name>` are created (or reused) in `notes`.
    pub fn create(&self, notes: &mut Notes, name: &str, about: &str) -> Result<Product, String> {
        let name = clean_name(name)?;
        let mut s = self.inner.lock().unwrap();
        if s.products.len() >= MAX_PRODUCTS {
            return Err(format!("at most {MAX_PRODUCTS} products"));
        }
        if s.products.iter().any(|p| p.name.eq_ignore_ascii_case(&name)) {
            return Err("you already have a product with that name".into());
        }
        let side = notes.sidebar();
        let parent = match side.books.iter().find(|b| b.parent.is_none() && b.name == FOLDER) {
            Some(b) => b.id.clone(),
            None => notes.create_book(FOLDER, None)?,
        };
        let book = match side.books.iter().find(|b| b.parent.as_deref() == Some(parent.as_str()) && b.name.eq_ignore_ascii_case(&name)) {
            Some(b) => b.id.clone(),
            None => notes.create_book(&name, Some(&parent))?,
        };
        let tag = notes.create_tag(&tag_name(&name))?;
        let id = format!("p{}", chrono::Utc::now().timestamp_millis().max(0) as u64 * 1000 + s.products.len() as u64);
        let p = Product { id, name, about: about.trim().chars().take(400).collect(), color: COLORS[s.products.len() % COLORS.len()].into(), book: Some(book), tag: Some(tag), jira_projects: vec![], confluence_spaces: vec![] };
        s.products.push(p.clone());
        self.save(&s)?;
        Ok(p)
    }

    pub fn update(&self, id: &str, about: &str, jira_projects: Vec<String>, confluence_spaces: Vec<String>) -> Result<(), String> {
        let jira: Vec<String> = jira_projects.iter().map(|k| k.trim().to_ascii_uppercase()).filter(|k| !k.is_empty()).collect();
        let spaces: Vec<String> = confluence_spaces.iter().map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect();
        if jira.len() > 20 || spaces.len() > 20 || !jira.iter().all(|k| valid_key(k)) || !spaces.iter().all(|k| valid_key(k)) {
            return Err("project and space keys are letters, digits, - and _".into());
        }
        let mut s = self.inner.lock().unwrap();
        let p = s.products.iter_mut().find(|p| p.id == id).ok_or("that product does not exist")?;
        p.about = about.trim().chars().take(400).collect();
        p.jira_projects = jira.into_iter().collect::<HashSet<_>>().into_iter().collect();
        p.jira_projects.sort();
        p.confluence_spaces = spaces.into_iter().collect::<HashSet<_>>().into_iter().collect();
        p.confluence_spaces.sort();
        let snapshot = s.clone();
        self.save(&snapshot)
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<(), String> {
        let name = clean_name(name)?;
        let mut s = self.inner.lock().unwrap();
        if s.products.iter().any(|p| p.id != id && p.name.eq_ignore_ascii_case(&name)) {
            return Err("you already have a product with that name".into());
        }
        s.products.iter_mut().find(|p| p.id == id).ok_or("that product does not exist")?.name = name;
        let snapshot = s.clone();
        self.save(&snapshot)
    }

    /// Removes the product from the list. Its notes, notebook and tag stay.
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let mut s = self.inner.lock().unwrap();
        s.products.retain(|p| p.id != id);
        if s.active.as_deref() == Some(id) {
            s.active = None;
        }
        let snapshot = s.clone();
        self.save(&snapshot)
    }

    pub fn set_active(&self, id: Option<&str>) -> Result<(), String> {
        let mut s = self.inner.lock().unwrap();
        if let Some(id) = id {
            if !s.products.iter().any(|p| p.id == id) {
                return Err("that product does not exist".into());
            }
        }
        s.active = id.map(String::from);
        let snapshot = s.clone();
        self.save(&snapshot)
    }

    pub fn members(&self, notes: &Notes, id: &str) -> ProductMembers {
        let s = self.inner.lock().unwrap();
        let Some(p) = s.products.iter().find(|p| p.id == id) else { return ProductMembers::default() };
        let (n, t) = notes.product_members(p.book.as_deref(), p.tag.as_deref());
        let (mut n, mut t): (Vec<String>, Vec<String>) = (n.into_iter().collect(), t.into_iter().collect());
        n.sort();
        t.sort();
        ProductMembers { notes: n, tasks: t }
    }

    /// The note and task ids of the active product, or none when all products are shown.
    pub fn active_members(&self, notes: &Notes) -> Option<(HashSet<String>, HashSet<String>)> {
        let p = self.active()?;
        let (n, t) = notes.product_members(p.book.as_deref(), p.tag.as_deref());
        Some((n, t))
    }
}

// ---- commands ------------------------------------------------------------------------------------------

pub type ProductsShared<'a> = State<'a, Arc<ProductsState>>;
type NotesShared<'a> = State<'a, Arc<Mutex<Notes>>>;

fn lock<'a>(n: &'a NotesShared) -> Result<std::sync::MutexGuard<'a, Notes>, String> {
    n.lock().map_err(|_| "internal state is unavailable".to_string())
}

#[tauri::command]
pub fn products_status(p: ProductsShared) -> ProductsStatus {
    p.status()
}

/// Adds a product (and makes it the active one, since you are about to work on it).
#[tauri::command]
pub fn products_create(p: ProductsShared, po: crate::po::PoShared, notes: NotesShared, name: String, about: String) -> Result<ProductsStatus, String> {
    if po.is_running() {
        return Err("Find ideas is still running: stop it first".into());
    }
    let product = p.create(&mut *lock(&notes)?, &name, &about)?;
    p.set_active(Some(&product.id))?;
    po.switch(Some(&product.id))?;
    Ok(p.status())
}

#[tauri::command]
pub fn products_update(p: ProductsShared, id: String, about: String, jira_projects: Vec<String>, confluence_spaces: Vec<String>) -> Result<ProductsStatus, String> {
    p.update(&id, &about, jira_projects, confluence_spaces)?;
    Ok(p.status())
}

#[tauri::command]
pub fn products_rename(p: ProductsShared, id: String, name: String) -> Result<ProductsStatus, String> {
    p.rename(&id, &name)?;
    Ok(p.status())
}

#[tauri::command]
pub fn products_delete(p: ProductsShared, po: crate::po::PoShared, id: String) -> Result<ProductsStatus, String> {
    let was_active = p.active().is_some_and(|a| a.id == id);
    if was_active {
        po.switch(None)?;
    }
    p.delete(&id)?;
    Ok(p.status())
}

/// Chooses the product that is the context (`None`: all products).
#[tauri::command]
pub fn products_set_active(p: ProductsShared, po: crate::po::PoShared, id: Option<String>) -> Result<ProductsStatus, String> {
    if id.as_deref().is_some_and(|i| p.status().products.iter().all(|x| x.id != i)) {
        return Err("that product does not exist".into());
    }
    po.switch(id.as_deref())?;
    p.set_active(id.as_deref())?;
    Ok(p.status())
}

#[tauri::command]
pub fn products_members(p: ProductsShared, notes: NotesShared, id: String) -> Result<ProductMembers, String> {
    Ok(p.members(&*lock(&notes)?, &id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(name: &str) -> (Notes, PathBuf) {
        let dir = std::env::temp_dir().join(format!("nf-products-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        (Notes::open_with_vault(dir.join("notes.db"), &dir.join("vault")).unwrap(), dir)
    }

    #[test]
    fn a_product_gets_a_notebook_and_a_tag_and_survives_a_restart() {
        let (mut notes, dir) = setup("create");
        let ps = ProductsState::open(&dir);
        let p = ps.create(&mut notes, "  Payslip   portal ", "For HR admins").unwrap();
        assert_eq!((p.name.as_str(), p.about.as_str()), ("Payslip portal", "For HR admins"));
        let side = notes.sidebar();
        let products_folder = side.books.iter().find(|b| b.name == "Products" && b.parent.is_none()).expect("a Products folder");
        assert!(side.books.iter().any(|b| b.name == "Payslip portal" && b.parent.as_deref() == Some(products_folder.id.as_str())));
        assert!(side.tags.iter().any(|t| t.name == "product/Payslip-portal"));
        // a second product reuses the Products folder; names are unique
        let q = ps.create(&mut notes, "Time & rota", "").unwrap();
        assert_ne!(p.color, q.color);
        assert_eq!(notes.sidebar().books.iter().filter(|b| b.name == "Products").count(), 1);
        assert!(ps.create(&mut notes, "payslip portal", "").is_err());
        for bad in ["", "x", "a/b", "a:b"] {
            assert!(ps.create(&mut notes, bad, "").is_err(), "{bad}");
        }
        ps.set_active(Some(&q.id)).unwrap();
        let again = ProductsState::open(&dir);
        assert_eq!(again.status().products.len(), 2);
        assert_eq!(again.active().unwrap().name, "Time & rota");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn notes_and_tasks_belong_by_notebook_or_by_tag_and_nothing_else() {
        let (mut notes, dir) = setup("members");
        let ps = ProductsState::open(&dir);
        let pay = ps.create(&mut notes, "Payslip portal", "").unwrap();
        let rota = ps.create(&mut notes, "Time and rota", "").unwrap();
        let in_folder = notes.create_note_in("Products/Payslip portal", "In the folder", "x", &[]).unwrap();
        let tagged = notes.create_note_in("", "Tagged only", "x", &[tag_name("Payslip portal")]).unwrap();
        let other = notes.create_note_in("Products/Time and rota", "Other product", "x", &[]).unwrap();
        let none = notes.create_note_in("", "No product", "x", &[]).unwrap();
        let m = ps.members(&notes, &pay.id);
        assert!(m.notes.contains(&in_folder.id) && m.notes.contains(&tagged.id));
        assert!(!m.notes.contains(&other.id) && !m.notes.contains(&none.id));
        assert_eq!(ps.members(&notes, &rota.id).notes, vec![other.id.clone()]);
        assert!(ps.members(&notes, "nope").notes.is_empty());
        // the active context is the same set; with all products there is none
        assert!(ps.active_members(&notes).is_none());
        ps.set_active(Some(&pay.id)).unwrap();
        assert_eq!(ps.active_members(&notes).unwrap().0.len(), 2);
        // a note moved to the trash is not a member
        notes.trash(&tagged.id).unwrap();
        assert_eq!(ps.members(&notes, &pay.id).notes, vec![in_folder.id]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn deleting_or_editing_a_product_never_touches_the_notes() {
        let (mut notes, dir) = setup("delete");
        let ps = ProductsState::open(&dir);
        let p = ps.create(&mut notes, "Payslip portal", "").unwrap();
        let n = notes.create_note_in("Products/Payslip portal", "Keep me", "x", &[]).unwrap();
        ps.update(&p.id, "About", vec!["pay".into(), "PAY".into(), " hr2 ".into()], vec!["RES".into()]).unwrap();
        let got = ps.status().products[0].clone();
        assert_eq!((got.jira_projects, got.confluence_spaces), (vec!["HR2".to_string(), "PAY".to_string()], vec!["RES".to_string()]));
        assert!(ps.update(&p.id, "", vec!["P A Y".into()], vec![]).is_err());
        assert!(ps.rename(&p.id, "Payslips").is_ok() && ps.status().products[0].name == "Payslips");
        ps.set_active(Some(&p.id)).unwrap();
        ps.delete(&p.id).unwrap();
        assert!(ps.status().products.is_empty() && ps.status().active.is_none());
        assert!(notes.get(&n.id).is_ok(), "the note is still there");
        assert!(ps.set_active(Some("gone")).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}
